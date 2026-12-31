// Erzeugender Test der Zusammenspiel-Regeln: zufällig zusammengesetzte Schaltungen und Kupferwege, deren Wahrheit hier eigenständig gerechnet wird, ohne den Code der
// Regeln. Geprüft wird nur zweierlei: „In Ordnung" steht nie bei einer Schaltung, die nachweislich schlecht ist, und zu keinem erwarteten Teil schweigt eine Regel.
// Unbekannte Namen haben hier ein festes, zufälliges Verhalten: Die Regel kennt es nicht und darf deshalb nie „in Ordnung" sagen, wenn es schadet.
//   npx tsx tests/stufe2Zufall.ts [Fälle je Regel] [Startwert]
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { rulesOf } from '../src/core/rules'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { gelesen } from '../src/core/parts/origin'
import { DEAD } from '../src/core/parts/stageParts'
import { bottleneck } from '../src/core/current/bottleneck'
import { kelvin } from '../src/core/quality/kelvin'
import { sensorPlace } from '../src/core/quality/sensorPlace'
import { channels } from '../src/core/review/channels'
import { crystalStart } from '../src/core/review/crystalStart'
import { limitCtx } from '../src/core/review/derating'
import { driveRules } from '../src/core/review/driveRules'
import { isoGap } from '../src/core/review/isoGap'
import type { Rule } from '../src/core/review/outcome'
import { pairRules } from '../src/core/review/pairRules'
import { rfPath } from '../src/core/review/rfPath'
import { timing } from '../src/core/review/timing'
import { tripCurrent } from '../src/core/review/tripCurrent'
import type { ValueCtx } from '../src/core/review/valueRules'
import { Bench } from './fixtures/bench'
import { schaltung, type P } from './fixtures/schaltung'

const N = +(process.argv[2] ?? 400), SEED = +(process.argv[3] ?? 20261231); let failed = 0
/** kleiner Zufallsgenerator mit Startwert, damit jeder Fall wiederkommt */
let state = SEED; const rnd = () => { state = state + 0x6d2b79f5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const pick = <T,>(l: readonly T[]): T => l[Math.floor(rnd() * l.length)], chance = (p: number) => rnd() < p, between = (a: number, b: number) => a + (b - a) * rnd(), logBetween = (a: number, b: number) => a * (b / a) ** rnd()
const R = 'Resistor_SMD:R_0805_2012Metric', C = 'Capacitor_SMD:C_0805_2012Metric', SOT = 'Package_TO_SOT_SMD:SOT-23', T220 = 'Package_TO_SOT_THT:TO-220-3_Vertical', L = 'Inductor_SMD:L_7.3x7.3', C4 = 'Capacitor_SMD:C_0402_1005Metric', L4 = 'Inductor_SMD:L_0402_1005Metric'
const ohms = (v: number) => v >= 1e6 ? `${+(v / 1e6).toPrecision(3)}M` : v >= 1e3 ? `${+(v / 1e3).toPrecision(3)}k` : `${+v.toPrecision(3)}`, farads = (v: number) => v >= 1e-6 ? `${+(v * 1e6).toPrecision(3)}uF` : v >= 1e-9 ? `${+(v * 1e9).toPrecision(3)}nF` : `${+(v * 1e12).toPrecision(3)}pF`
learnCatalog([
  { code: 'C920001', descr: '100V 80A 170nC@10V 4V@250uA 7.5nF 1 N-channel MOSFETs', category: 'MOSFETs' }, { code: 'C920002', descr: '100V 20A 12nC@10V 4V@250uA 800pF 1 N-channel MOSFETs', category: 'MOSFETs' }, { code: 'C920003', descr: '1W 2512 Current Sense Resistors', category: 'Current Sense Resistors / Shunt Resistors' }, { code: 'C920004', descr: '3W 2512 Current Sense Resistors', category: 'Current Sense Resistors / Shunt Resistors' }
])

/** Ein Fall: die Platine, was erwartet wird („U1|L1": eines von beiden), und je Teil, ob „in Ordnung" eine falsche Entwarnung wäre */
interface Case { b: Board; expect: string[]; bad: Record<string, string | undefined>; /** alles bekannt und mit Reserve gut: Hier soll die Regel es auch sagen können */ good?: string[] }
const volts = (b: Board, v: Record<string, number>) => Object.entries(v).filter(([n]) => b.nets.includes(n)).reduce((q, [net, u]) => setNetVoltageTool(q, { net, volts: u }).board, b)
const props = (b: Board, p: Record<string, Record<string, string>>): Board => ({ ...b, footprints: b.footprints.map(f => p[f.ref] ? { ...f, props: { ...f.props, ...p[f.ref] } } : f) })
/** Nicht bestückte Teile: Sie stehen auf der Platine, wirken aber nicht */
const unfit = (b: Board, refs: Iterable<string>): Board => { const s = new Set(refs); return s.size ? { ...b, footprints: b.footprints.map(f => s.has(f.ref) ? { ...f, dnp: true } : f) } : b }
/** Änderungen, die an der Wahrheit nichts ändern: anderer Netzname, Brücke (0 Ω, Ferrit, geschlossener Lötjumper) in einer Leitung, leeres Teil oder offener Lötjumper daneben. An Namen, die etwas bedeuten, und an Teilen, um die es geht, wird nicht gerührt */
const NAMES = ['$1N88', 'N$12', 'NET_7', 'Net-(Q7-Pad1)', 'EN_12V', 'PUMPE_5V', 'TEST', 'X']
function vary(k: Case, bridges: boolean): string[] {
  const did: string[] = [], keep = /GND|^\+|^V|SRC|EIN|^M\d?$|ANT|^CT|BIAS|TEMP|NTC|OTP|^PH|^LAST$|^SH$|^\$|^$/, b = k.b = { ...k.b, nets: [...k.b.nets], footprints: k.b.footprints.map(f => ({ ...f, pads: f.pads.map(p => ({ ...p })) })) }, free = () => b.nets.map((n, i) => i).filter(i => i && !keep.test(b.nets[i]) && !(b.nets[i] in (b.rules?.netCurrent ?? {})) && !(b.nets[i] in (b.netVolts ?? {})))
  const add = (ref: string, value: string, lib: string, a: number, z: number, dnp = false) => { const f = schaltung([[ref, value, lib, '1:A 2:B']]).footprints[0]; f.pads[0].net = a; f.pads[1].net = z; f.dnp = dnp; b.footprints.push(f) }
  if (chance(0.3)) { const l = free(), i = pick(l), n = pick(NAMES); if (l.length && !b.nets.includes(n)) { did.push(`${b.nets[i]} heißt ${n}`); b.nets[i] = n } }
  if (bridges && chance(0.3)) { const l = free(), i = pick(l), at = l.length ? b.footprints.flatMap(f => f.pads.filter(p => p.net === i).map(p => ({ f, p }))) : []; if (at.length > 1) { const { f, p } = pick(at), j = b.nets.push('BRUECKE') - 1; p.net = j; const [r, v, lib] = pick([['R90', '0', R], ['FB90', '600R@100MHz', 'L_0603'], ['JP90', 'SolderJumper_2_Bridged', 'Jumper:SolderJumper-2_P1.3mm_Bridged']]); add(r, v, lib, i, j); did.push(`${r} vor ${f.ref}`) } }
  if (chance(0.3) && b.nets.length > 3) { const i = 1 + Math.floor(rnd() * (b.nets.length - 1)), j = 1 + Math.floor(rnd() * (b.nets.length - 1)); if (i !== j) { if (chance(0.5)) add('R91', pick(['0', '10k', '100']), R, i, j, true); else add('JP91', 'SolderJumper_2_Open', 'Jumper:SolderJumper-2_P1.3mm_Open', i, j); did.push('leeres Teil daneben') } }
  return did
}
/** So viele Treffer sind zu erwarten; bei wenigen Fällen darf der Zufall um zwei Standardabweichungen darunter liegen */
const quota = (n: number, least: number) => Math.max(0, Math.floor(n * least - 2 * Math.sqrt(n * least)))
function trial(name: string, rule: Rule, make: () => Case, n = N, least = 0.02, bridges: boolean | undefined = true): void {
  let wrong = 0, silent = 0, fine = 0, goods = 0, goodFine = 0, badSeen = 0, alarm = 0; const say: string[] = []
  for (let i = 0; i < n; i++) {
    const at = state, k = make(), did = bridges === undefined ? [] : vary(k, bridges), open: ValueCtx['open'] = [], refs = new Set<string>(), hits: string[] = [], res = rule({ limits: limitCtx(k.b), open, isEsd: () => false, add: (s, r, t, _d, _q, l) => { l.forEach(q => refs.add(q)); if (s !== 'info') hits.push(`${s} ${r} ${t}`) } }), told = new Set([...refs, ...open.map(o => o.ref), ...res.fine])
    const plan = () => k.b.footprints.map(f => `${f.ref} ${f.value} [${f.pads.map(p => `${p.pin ?? p.num}:${k.b.nets[p.net]}`).join(' ')}${f.dnp ? ' nicht bestückt' : ''}]`).join('; ') + (did.length ? ` (${did.join(', ')})` : '')
    for (const [ref, why] of Object.entries(k.bad)) if (why) { badSeen++; if (res.fine.includes(ref)) { wrong++; if (say.length < 4) say.push(`Startwert ${at}: ${ref} „in Ordnung", aber ${why}\n      ${plan()}`) } }
    for (const ref of k.expect) if (!ref.split('|').some(r => told.has(r))) { silent++; if (say.length < 4) say.push(`Startwert ${at}: ${ref} bleibt still\n      ${plan()}`) }
    if (res.fine.length) fine++
    if (k.good?.length) { goods++; if (k.good.every(r => r.split('|').some(q => res.fine.includes(q)))) goodFine++; else if (hits.length) { alarm++; if (say.length < 4) say.push(`Startwert ${at}: gute Schaltung gemeldet: ${hits[0]}\n      ${plan()}`) } }
  }
  const ok = !wrong && !silent && !alarm && fine >= quota(n, least) && (badSeen > 0 || n < 50); if (!ok) failed++
  console.log(`${ok ? '  ok  ' : '  FEHLER  '}${name}: ${n} Fälle, ${badSeen} schlechte, davon ${wrong} entwarnt, ${silent} still, ${fine} mit „in Ordnung"${goods ? `; von ${goods} nachweislich guten ${goodFine} bestätigt, ${alarm} gemeldet` : ''}`); say.forEach(t => console.log(`    ${t}`))
}

// ================================================================ Ruhepegel am Gate
/** Bausteine mit bekanntem und mit unbekanntem Namen; das wahre Verhalten steht nur hier */
const DRIVE = [['UCC27524', 'INA', 'OUTA', 1], ['UCC27523', 'INA', 'OUTA', -1], ['TC4420', 'INPUT', 'OUTPUT', 1], ['TC4429', 'INPUT', 'OUTPUT', -1], ['MIC4427', 'INA', 'OUTA', 1]] as const, STRANGE = ['OUT', 'VO', 'GATE', 'PGATE', 'DRV', 'VSW', 'CSOUT', 'ISOUT', 'ENOUT', 'PG', 'HO', 'G', '7', 'FAULT', 'VREF', 'VGATE']
/** Was die Anschlüsse im Reset tun, hier eigens aus den Datenblättern eingetragen: Ziel (V) und typischer interner Widerstand (Ω); 0 = hochohmig.
 *  ESP32 v5.3 S. 52/69, STM32G431 DS12589 S. 50/60/111, STM32F103 RM0008 Kap. 9.1.1 und DS5319 S. 61, ATmega328P S. 59, RP2040 Tab. 346/646 */
const REST = [['STM32G431CBU6', 'PB0', 0, 0], ['STM32G431CBU6', 'PB4', 3.3, 40e3], ['STM32G431CBU6', 'PA15', 3.3, 40e3], ['STM32G431CBU6', 'PA14', 0, 40e3], ['STM32F103C8T6', 'PB1', 0, 0], ['STM32F103C8T6', 'PB4', 3.3, 40e3], ['ATmega328P', 'PB5', 0, 0], ['ESP32-WROOM-32E', 'IO15', 3.3, 45e3], ['ESP32-WROOM-32E', 'IO5', 3.3, 45e3], ['ESP32-WROOM-32E', 'IO4', 0, 45e3], ['ESP32-WROOM-32E', 'IO25', 0, 0], ['RP2040', 'GPIO7', 0, 65e3], ['STM32L152RE', 'PB4', 3.3, 40e3]] as const
trial('Ruhepegel an den Gates', driveRules, () => {
  const parts: P[] = [], v: Record<string, number> = { '+3V3': 3.3, '+5V': 5, '+12V': 12, '+24V': 24 }, ch = pick(['N', 'N', 'P'] as const), top = pick(['+12V', '+24V', '+5V', '+3V3']), blindTop = chance(0.15), src = ch === 'P' ? blindTop ? 'VQUELLE' : top : chance(0.2) ? 'SRC' : 'GND', vs = ch === 'P' ? v[top] : 0
  if (src === 'SRC') parts.push(['RS1', '0.05', 'R_2512', '1:SRC 2:GND'])
  const empty = new Set<string>()
  // Ruhespannung hinter dem Reihenwiderstand; undefined = niemand legt sie fest
  let node = 'G0', source = 0, rest: number | undefined, unknown = false, vague = false
  const ctl = pick(['pwmL', 'pwmH', 'mcu', 'mcu', 'none', 'strange', 'module', 'plug'] as const), sup = pick(['+3V3', '+5V', '+12V'])
  const stage = pick(['none', 'none', 'driver', 'driver', 'npn', 'nmos', 'hc14', 'strange', 'opto'] as const), from = stage === 'none' ? 'GG' : 'CT'
  const pulls = (net: string, floating: boolean, inner?: [volts: number, ohm: number]): number | undefined => { const l: [number, number][] = inner ? [[inner[0], 1 / inner[1]]] : []; for (const [i, to] of [pick(['GND', 'GND', src, '+3V3', '+12V', '']), chance(0.15) ? pick(['GND', '+3V3', '+12V']) : ''].entries()) if (to && to !== net) { const o = pick([1e3, 4.7e3, 1e4, 4.7e4, 1e5, 1e6]), ref = `R${net}${i + 1}`.replace(/[^A-Z\d]/g, '').replace(/^R[A-Z]+/, `R${net === 'GG' ? 2 : 3}`); parts.push([ref, ohms(o), R, `1:${net} 2:${to}`]); if (chance(0.1)) { empty.add(ref); continue } l.push([to === 'GND' || to === 'SRC' ? 0 : to === 'VQUELLE' ? vs : v[to], 1 / o]) } source = floating && l.length ? 1 / l.reduce((q, [, g]) => q + g, 0) : 0; return !floating || !l.length ? undefined : l.reduce((s, [u, g]) => s + u * g, 0) / l.reduce((s, [, g]) => s + g, 0) }
  // Am Anfang der Kette
  let head: number | undefined, inner: [number, number] | undefined
  if (ctl === 'pwmL') { parts.push(['U1', pick(['SG3525A', 'UC3843']), 'SOIC-16', `11/OUTPUT:${from} 12/GND:GND 15/VCC:+12V`]); head = 0 } else if (ctl === 'pwmH') { parts.push(['U1', 'SG3527A', 'SOIC-16', `11/OUTPUTA:${from} 12/GND:GND 15/VCC:+12V`]); head = 12 }
  else if (ctl === 'mcu') { const [ic, pin, u, o] = pick(REST); if (o) inner = [u, o]; parts.push(['U1', ic, 'QFN-48', `1/VDD:+3V3 2/VSS:GND 29/${pin}:${from}`]) } else if (ctl === 'strange') { head = pick([0, 5]); unknown = true; parts.push(['U1', 'XYZ4711', 'SOIC-8', `1/VCC:+5V 2/GND:GND 5/${pick(STRANGE)}:${from}`]) }
  else if (ctl === 'module') { head = pick([0, 3.3]); unknown = true; parts.push(['MOD1', 'PWM-Modul', 'Module:XY', `1/${pick(['PWM', 'OUT', 'SIG'])}:${from} 2/GND:GND 3/VCC:+5V`]) } else if (ctl === 'plug') { head = pick([0, 5]); unknown = true; parts.push(['J3', 'Stecker', 'TB', `1:${from} 2:GND`]) }
  const pull1 = pulls(from, head === undefined, inner), level = head ?? pull1
  if (stage === 'none') { rest = level; node = 'GG' } else {
    let drives: number | undefined, tri = false
    // Strom, den ein Pull-up hinter dem ruhenden Controller hergibt: Eine Basis oder LED braucht ihn wirklich
    const feed = source, amps = feed ? Math.max(0, (level ?? 0) - 1) / feed : 1, high = level !== undefined && level > 1.6, low = level !== undefined && level < 0.4
    if (stage === 'driver' || stage === 'strange') { const [n, i, o, f] = stage === 'driver' ? pick(DRIVE) : ['XYZ99', pick(['IN', 'INA', 'CTL', '2']), pick(STRANGE), pick([1, -1])] as const; parts.push(['U2', n, 'SOIC-8', `2/${i}:CT 3/GND:GND 6/VDD:${sup} 7/${o}:GG`]); if (stage === 'strange') unknown = true; drives = high || low ? (high === (f === 1) ? v[sup] : 0) : undefined; if (level === undefined && !/UCC275/.test(n)) unknown = true; if (level === undefined && /UCC275/.test(n)) drives = 0 }
    else if (stage === 'npn') { parts.push(['R8', '1k', R, '1:CT 2:BB'], ['Q8', 'MMBT3904', SOT, '1/B:BB 2/E:GND 3/C:GG']); tri = !high; drives = high ? 0 : undefined; if (level !== undefined && !high && !low || high && amps < 1e-3) unknown = vague = true }
    else if (stage === 'nmos') { parts.push(['Q8', '2N7002', SOT, '1/G:CT 2/S:GND 3/D:GG']); if (level === undefined) unknown = true; tri = !high; drives = high ? 0 : undefined; if (level !== undefined && level > 0.8 && level < 3) unknown = true }
    else if (stage === 'hc14') { parts.push(['U2', '74HC14', 'SOIC-14', '1/1A:CT 2/1Y:GG 7/GND:GND 14/VCC:+5V']); if (level === undefined) unknown = true; drives = high ? 0 : low ? 5 : undefined; if (!high && !low) unknown = true }
    else { parts.push(['R8', '330', R, '1:CT 2:LE'], ['U2', 'PC817', 'DIP-4', '1/A:LE 2/K:GND 4/C:GG 3/E:GND']); const lit = high && amps > 1e-3; tri = !lit; drives = lit ? 0 : undefined; if (high && amps > 2e-5 && amps < 2e-3) unknown = vague = true }
    const pull2 = pulls('GG', drives === undefined); rest = drives ?? (tri ? pull2 : undefined); node = 'GG'
  }
  parts.push(['R1', ohms(pick([4.7, 10, 47, 220])), R, `1:${node} 2:G1`])
  const load = pick(['coil', 'coil', 'plug'] as const), fet = ch === 'N' ? pick(['IRF540N', 'IRLZ44N', 'AO3400A']) : pick(['IRF9540N', 'AO3401A']), far = ch === 'N' ? '+12V' : 'GND', dual = ch === 'N' && chance(0.12)
  parts.push(dual ? ['Q1', 'IRF7341', 'SOIC-8', `1/S1:${src} 2/G1:G1 3/S2:${src} 4/G2:G1 5/D2:DD 7/D1:DD`] : ['Q1', fet, T220, `1/G:G1 2/D:DD 3/S:${src}`])
  parts.push(load === 'coil' ? ['L1', '47uH', L, `1:DD 2:${ch === 'N' ? far : 'AUS'}`] : ['J1', 'Klemme', 'TB', `1:DD 2:${far}`]); if (load === 'coil' && ch === 'P') parts.push(['D1', 'SS34', 'D_SMA', '1/K:DD 2/A:GND'])
  const u = rest === undefined ? undefined : ch === 'N' ? rest : vs - rest, on = u !== undefined && u > 2.6
  const bad = vague ? undefined : on && load === 'coil' ? `der Schalter leitet in Ruhe (${u!.toFixed(1)} V zwischen Gate und Source), die Spule liegt dauernd an` : rest === undefined && !unknown ? 'niemand legt den Ruhepegel fest' : u !== undefined && u > 0.9 && u <= 2.6 ? `das Gate liegt halb offen bei ${u.toFixed(1)} V` : undefined
  const b = unfit(volts(schaltung(parts), v), empty), clear = !unknown && !dual && !blindTop && u !== undefined && u < 0.3 && ctl.startsWith('pwm') && (['none', 'npn'].includes(stage) || stage === 'driver' && !parts.some(p => p[1].startsWith('MIC')))
  return { b, expect: ['Q1'], bad: { Q1: bad }, ...(clear && parts.filter(p => /^R[23]\d?$/.test(p[0])).length < 2 && !(ch === 'P' && stage === 'none') ? { good: ['Q1'] } : {}) }
})

// Brücke am Controller: Beide Gates hochohmig, die Widerstände entscheiden. Oben N- oder P-Kanal, Fußpunkt an Masse oder hinter einem Messwiderstand, Versorgung mit oder ohne bekannte Spannung
trial('Brücke im Reset', driveRules, () => {
  const p = chance(0.5), top = pick(['+24V', '+12V', '$1N88']), vt = top === '+12V' ? 12 : 24, foot = pick(['GND', 'GND', 'SRC']), one = pick(['einzeln', 'einzeln', 'doppelt'] as const), pull = () => pick(['GND', 'GND', '+3V3', '']), a = pull(), b = pull(), o = () => ohms(pick([1e3, 1e4, 1e5]))
  const parts: P[] = [['U1', 'STM32G431CBU6', 'QFN-48', '1/VDD:+3V3 2/VSS:GND 29/PA8:HA 30/PA9:HB'], ...(a ? [['R1', o(), R, `1:HA 2:${a}`]] as P[] : []), ...(b ? [['R2', o(), R, `1:HB 2:${b}`]] as P[] : []), pick([['J2', 'Motor', 'TB', '1:M 2:M2'], ['L1', '10uH', L, '1:M 2:AUS']] as P[])]
  if (foot === 'SRC') parts.push(['RS1', pick(['0.05', '1mΩ', '0.22']), 'R_2512', '1:SRC 2:GND'])
  // P-Kanal oben: ein 2N7002 zieht das Gate herunter; sein Pegel dreht die Wirkung um
  if (p) parts.push(['Q3', '2N7002', SOT, '1/G:HA 2/S:GND 3/D:GP'], ['R3', '1k', R, `1:GP 2:${top}`]); const gate = p ? 'GP' : 'HA'
  if (one === 'einzeln') parts.push(['Q1', p ? 'IRF9540N' : 'IRLZ44N', T220, p ? `1/G:${gate} 2/D:M 3/S:${top}` : `1/G:${gate} 2/D:${top} 3/S:M`], ['Q2', 'IRLZ44N', T220, `1/G:HB 2/D:M 3/S:${foot}`]); else parts.push(['Q1', p ? 'AO4606' : 'IRF7341', 'SOIC-8', p ? `1/S1:${foot} 2/G1:HB 3/S2:${top} 4/G2:${gate} 5/D2:M 7/D1:M` : `1/S1:${foot} 2/G1:HB 3/S2:M 4/G2:${gate} 5/D2:${top} 7/D1:M`])
  const up = a === '+3V3', dn = b === '+3V3', refs = one === 'einzeln' ? ['Q1', 'Q2'] : ['Q1'], why = up && dn ? 'beide Schalter leiten im Reset und schließen die Versorgung kurz' : undefined
  return { b: volts(schaltung(parts), { '+3V3': 3.3, '+12V': 12, '+24V': 24 }), expect: refs, bad: Object.fromEntries(refs.map(r => [r, why ?? (!a && (r === 'Q1') || !b && (r === 'Q2' || one === 'doppelt') ? 'niemand legt den Ruhepegel fest' : undefined)])), ...(a === 'GND' && b === 'GND' && one === 'einzeln' && top !== '$1N88' && vt ? { good: refs } : {}) }
})

// ================================================================ Schaltzeit gegen Totzeit, Bootstrap am selben Treiber
/** wahre Totzeit (s), kleinster Wert */
DEAD.push({ re: /TESTDRV1/, min: 400e-9, max: 650e-9, sink: 0.27, how: 'höchstens', src: gelesen('Prüfbaustein', 'erdacht, gilt nur in diesem Test') })
const DT = [['TESTDRV1', 400e-9], ['IR2104', 400e-9], ['IRS2184', 280e-9], ['IRS2109', 400e-9], ['IRS20957S', 8e-9], ['IR2108', 200e-9], ['LM5109', 0], ['XYZ2104X', 60e-9]] as const, QG = { C920001: { q: 170e-9, ciss: 7.5e-9 }, C920002: { q: 12e-9, ciss: 800e-12 }, '': { q: 300e-9, ciss: 15e-9 } }
const half = (): { b: Board; t: { off: number; on: number }[]; dead: number; boot: number; q: number; clear: boolean; fed: boolean } => {
  const [ic, dead] = pick(DT), r = logBetween(1, 120), t: { off: number; on: number }[] = [], parts: P[] = [['U1', ic, 'SOIC-8', '1/VCC:+12V 2/IN:PWM 4/COM:GND 5/LO:LO 6/VS:M 7/HO:HO 8/VB:VB']], codes: Record<string, Record<string, string>> = {}; let clear = true
  const kind = pick(['none', 'none', 'fast', 'slow', 'blank', 'pnp', 'cap'] as const), k0 = pick(['C920001', 'C920002', 'C920001', '']) as keyof typeof QG
  for (const [i, [o, g, d, s]] of ([['HO', 'G1', '+24V', 'M'], ['LO', 'G2', 'M', 'GND']] as const).entries()) {
    const n = i + 1, m = chance(0.15) ? r * logBetween(0.2, 5) : r, odd = kind !== 'none' && chance(0.3) ? pick(['none', 'slow'] as const) : kind, q = QG[k0]; let off = m, on = m, extra = 0
    parts.push([`R${n}`, ohms(m), R, `1:${o} 2:${g}`], [`Q${n}`, k0 ? 'IRF540N' : 'XYZ123', T220, `1/G:${g} 2/D:${d} 3/S:${s}`]); if (k0) codes[`Q${n}`] = { LCSC: k0 }
    if (odd === 'fast') { parts.push([`D${n}`, '1N4148W', 'SOD-123', `1/K:${o} 2/A:${g}`]); off = 1 } else if (odd === 'slow') { parts.push([`D${n}`, '1N4148W', 'SOD-123', `1/K:${g} 2/A:${o}`]); on = 1 } else if (odd === 'blank') { const x = chance(0.5); parts.push([`D${n}`, '1N4148W', 'SOD-123', x ? `1:${o} 2:${g}` : `1:${g} 2:${o}`]); if (x) off = 1; else on = 1; clear = false } else if (odd === 'pnp') { parts.push([`Q${n + 2}`, 'MMBT3906', SOT, `1/B:${o} 2/E:${g} 3/C:${s}`]); off = 2; clear = false } else if (odd === 'cap') { extra = pick([1e-9, 10e-9, 22e-9]); parts.push([`C${n + 5}`, farads(extra), C, `1:${g} 2:${s}`]) }
    // Entladung von 12 V bis zur Schwelle 4 V, Laden bis 4 V; die Rechnung der Regel darf Reserve haben, hier zählt der nackte RC-Wert
    t.push({ off: off * (q.q / 10 + extra) * Math.log(12 / 4), on: on * (q.ciss + extra) * Math.log(12 / 8) })
  }
  const boot = logBetween(2e-9, 5e-6), where = pick(['M', 'M', 'M', 'M', 'GND', 'HO', '']); if (where) parts.push(['C1', farads(boot), C, `1:VB 2:${where}`]); parts.push(['L1', '10uH', L, '1:M 2:AUS'])
  // Bootstrap-Diode: meist da, manchmal nicht oder nicht bestückt. Keiner dieser Treiber bringt eine mit
  const diode = pick(['da', 'da', 'da', 'da', 'da', 'mit R', 'leer', ''] as const); if (diode) parts.push(['D9', 'ES1D', 'D_SMA', `1/K:${diode === 'mit R' ? 'VX' : 'VB'} 2/A:+12V`], ...(diode === 'mit R' ? [['R9', '2.2', R, '1:VX 2:VB']] as P[] : [])); const void1 = where && chance(0.08)
  return { fed: diode !== '' && diode !== 'leer', b: unfit(props(volts(schaltung(parts), { '+12V': 12, '+24V': 24 }), codes), [...(diode === 'leer' ? ['D9'] : []), ...(void1 ? ['C1'] : [])]), t, dead, boot: where === 'M' && !void1 ? boot : 0, q: QG[k0].q, clear: clear && k0 === 'C920002' && ic === 'TESTDRV1' }
}
trial('Schaltzeit gegen Totzeit', timing, () => {
  const h = half(), need = [h.t[0].off - h.t[1].on, h.t[1].off - h.t[0].on], over = need.map(q => q > 1.1 * h.dead && q > 1e-9), why = over.some(Boolean) ? `das Abschalten braucht ${(Math.max(...need) * 1e9).toFixed(0)} ns, die Totzeit ist ${(h.dead * 1e9).toFixed(0)} ns` : undefined
  return { b: h.b, expect: ['Q1', 'Q2'], bad: { Q1: over[0] ? why : undefined, Q2: over[1] ? why : undefined }, ...(h.clear && Math.max(...h.t.map(q => q.off)) < 0.6 * h.dead ? { good: ['Q1', 'Q2'] } : {}) }
}, N, 0.005)
trial('Bootstrap-Kondensator', pairRules, () => { const h = half(), dip = h.boot ? h.q / h.boot : Infinity; return { b: h.b, expect: ['U1'], bad: { U1: !h.fed ? 'keine Diode lädt den Kondensator' : dip > 1.1 ? h.boot ? `die Gate-Ladung senkt die Spannung um ${dip.toFixed(1)} V` : 'kein Kondensator zum Schaltausgang' : undefined } } })

// ================================================================ Anlaufstrom
trial('Anlaufstrom', timing, () => {
  const known = chance(0.75), css = logBetween(0.5e-9, 100e-9), out = logBetween(10e-6, 6800e-6), run = pick([0, 0, 0.5, 2]), i = out * 5 / (css * 0.8 / 2e-6), dark = chance(0.1)
  const b = volts(schaltung([['U1', known ? 'TPS54331D' : 'XYZ54331', 'SOIC-8', '1/BOOT:BST 2/VIN:+24V 3/EN:EN 4/SS:SS 5/VSENSE:FB 6/COMP:CP 7/GND:GND 8/PH:SW'], ['L1', '10uH', L, '1:SW 2:+5V'], ['C1', farads(css), C, '1:SS 2:GND'], ['C2', dark ? 'Elko' : farads(out), C, '1:+5V 2:GND'], ['R1', '10k', R, '1:+5V 2:FB'], ['R2', '1.9k', R, '1:FB 2:GND']], run ? { '+5V': run } : {}), { '+24V': 24, '+5V': 5 })
  return { b, expect: ['U1'], bad: { U1: i + run > 6.5 ? `Laden und Verbraucher brauchen ${(i + run).toFixed(1)} A` : undefined }, ...(known && !dark && run && i + run < 2.5 ? { good: ['U1'] } : {}) }
})

// ================================================================ Stromgrenze
trial('Stromgrenze', tripCurrent, () => {
  const r = logBetween(1e-3, 0.9), code = pick(['C920003', 'C920004', '']), w = code === 'C920003' ? 1 : code ? 3 : 0.5, vcc = 5, a = pick([1e3, 4.7e3, 1e4, 4.7e4]), d = pick([1e2, 1e3, 1e4]), ref = vcc * d / (a + d), gain = pick([1, 1, 20, 50]), via = pick(['Q', 'Q', 'J', 'U'] as const), fet = pick(['IRF540N', 'IRLB8721', 'XYZ123']), imax = fet === 'IRF540N' ? 33 : fet === 'IRLB8721' ? 62 : 5, run = pick([0, 0, logBetween(0.5, 50)]), trip = ref / gain / r, unknown = chance(0.15), hyst = chance(0.2) ? pick([1e6, 4.7e3]) : 0
  const parts: P[] = [['RS1', r < 0.1 ? `${+(r * 1e3).toPrecision(3)}mΩ` : ohms(r), 'R_2512', '1:SH 2:GND'], ['R1', ohms(a), R, '1:+5V 2:REF'], ['R2', ohms(d), R, '1:REF 2:GND'], ['U2', unknown ? 'XYZ393' : 'LM393', 'SOIC-8', '1/OUT1:AUS 2/IN1-:REF 3/IN1+:P 4/GND:GND 5/IN2+:GND 6/IN2-:GND 7/OUT2: 8/VCC:+5V'], via === 'Q' ? ['Q1', fet, T220, '1/G:G 2/D:VM 3/S:SH'] : via === 'J' ? ['J1', 'Klemme', 'TB', '1:VM 2:SH'] : ['U5', 'XYZ-Endstufe', 'SOIC-8', '1/VM:VM 2/PGND:SH 3/OUT:M1 4/IN:E1']]
  if (gain > 1) parts.push(['U1', gain === 20 ? 'INA240A1' : 'INA180A2', 'SOIC-8', '1/IN-:GND 8/IN+:SH 2/GND:GND 6/VS:+5V 5/OUT:P 3/REF1:GND 7/REF2:GND']); else parts.push(['R5', '1k', R, '1:SH 2:P']); if (hyst) parts.push(['R6', ohms(hyst), R, '1:P 2:AUS']); const heard = chance(0.9); if (heard) parts.push(['U9', 'STM32G431CBU6', 'QFN-48', '7/PA0:AUS'])
  const heat = trip * trip * r, over = !heard ? 'der Ausgang des Komparators führt nirgends hin' : heat > 1.1 * w ? `${heat.toFixed(1)} W an ${w} W` : via === 'Q' && trip > 1.1 * imax ? `${trip.toFixed(0)} A durch einen Transistor für ${imax} A` : run > 1.1 * trip ? `Abschaltung bei ${trip.toFixed(1)} A unter dem Betriebsstrom ${run.toFixed(1)} A` : undefined
  return { b: props(volts(schaltung(parts, run ? { SH: run } : {}), { '+5V': 5 }), code ? { RS1: { LCSC: code } } : {}), expect: ['RS1'], bad: { RS1: over }, ...(heard && code && via === 'Q' && fet !== 'XYZ123' && run && !unknown && !hyst && gain === 1 && heat < 0.6 * w && trip < 0.6 * imax && run < 0.8 * trip ? { good: ['RS1'] } : {}) }
}, N * 2, 0.004)

// ================================================================ HF-Weg und Leitung
trial('Bauteile im HF-Weg', rfPath, () => {
  const [ic, pin, f] = pick([['SX1262', 'RFO', [434, 915]], ['CC1101', 'RF_P', [434, 915]], ['STM32WB55', 'RF1', [2440, 2440]], ['nRF52840', 'ANT', [2440, 2440]], ['ESP32-C3', 'LNA_IN', [2440, 2440]], ['SX1276', 'RFO_HF', [868, 915]], ['XYZ868', 'RF_OUT', [868, 868]], ['SX1262', 'TXRF', [868, 868]]] as const), kind = pick(['L', 'C', 'R', 'FL'] as const), coil = logBetween(0.5e-9, 100e-9), cs = logBetween(0.3e-12, 100e-12), sh = logBetween(0.1e-12, 47e-12), w = f.map(m => 2 * Math.PI * m * 1e6), rs = pick([0, 47, 330])
  const gone = chance(0.1), pair = kind === 'L' && chance(0.3), parts: P[] = [['U1', ic, 'QFN-24', `1/${pin}:PA 2/VDD:+3V3 3/GND:GND`], ...(pair ? [['L3', `${(coil * 1e9).toFixed(1)}nH`, L4, '1:PM 2:ANT']] as P[] : []), kind === 'L' ? ['L2', `${(coil * 1e9).toFixed(1)}nH`, L4, `1:PA 2:${pair ? 'PM' : 'ANT'}`] : kind === 'C' ? ['C3', farads(cs), C4, '1:PA 2:ANT'] : kind === 'R' ? ['R3', ohms(rs), R, '1:PA 2:ANT'] : ['FL1', 'XYZ-Filter', 'Filter', '1:PA 2:ANT 3:GND'], ['C4', farads(sh), C4, '1:ANT 2:GND'], ['J1', 'U.FL', 'U.FL', '1/SIG:ANT 2/GND:GND']]
  // Schlecht heißt hier: in jedem möglichen Band mindestens 10 % jenseits der Grenze
  const xs = w.map(q => kind === 'L' ? q * coil * (pair ? 2 : 1) : kind === 'C' ? 1 / (q * cs) : kind === 'R' ? rs : 0), xp = w.map(q => 1 / (q * sh)), bad = gone ? 'das Reihenglied ist nicht bestückt' : Math.min(...xs) > 137 ? `${Math.min(...xs).toFixed(0)} Ω in Reihe` : Math.max(...xp) < 11 ? `${Math.max(...xp).toFixed(0)} Ω nach Masse` : undefined
  return { b: unfit(volts(schaltung(parts), { '+3V3': 3.3 }), gone ? ['L2', 'C3', 'R3', 'FL1'] : []), expect: ['U1'], bad: { U1: bad } }
}, N, 0.02, false)

// ================================================================ Quarz
trial('Anschwingen des Quarzes', crystalStart, () => {
  // Steilheit, Oszillatorpins und Frequenzbereich, eigens eingetragen: DS10314 S. 35/87, DS5319 S. 26/52, RP2040 S. 211
  const [ic, gm, oa, ob, top] = pick([['STM32F411CEU6', 1e-3, 'PH0', 'PH1', 26], ['STM32F103C8T6', 5e-3, 'PD0', 'PD1', 16], ['XYZ32', 0.2e-3, 'PF0', 'PF1', 99], ['RP2040', 0.2e-3, 'XIN', 'XOUT', 15]] as const), [pa, pb] = chance(0.85) ? [oa, ob] : pick([['PC14', 'PC15'], ['PA0', 'PA1']]), hz = pick([8, 12, 16, 25]), esr = pick([20, 40, 60, 100, 200, 500, 900]), cl = pick([8, 10, 12, 18, 20]), c0 = pick([2, 3, 5]), say = chance(0.6), ref = pick(['Y1', 'X1', 'Q1', 'XT1', 'CR1', 'QZ2', 'G1']), lib = pick(['Crystal_3225', 'EasyEDA:OSC-TH_L10.0-W4.5-P5.00', 'EasyEDA:OSC-SMD_4P-L3.2-W2.5-BL', 'HC-49', 'SMD-3225_4P']), cc = pick([4.7, 10, 16, 22, 33, 47]), pins = pick(['1:X1 2:X2', '1/OSC1:X1 2/OSC2:X2', '1/1:X1 2/GND:GND 3/3:X2 4/GND:GND'])
  const load = cc / 2 + 4, crit = 4 * esr * (2 * Math.PI * hz * 1e6 * (c0 + Math.max(cl, load)) * 1e-12) ** 2, min = 4 * esr * (2 * Math.PI * hz * 1e6 * (c0 + cl) * 1e-12) ** 2
  const b = props(volts(schaltung([['U1', ic, 'QFN-48', `5/${pa}:X1 6/${pb}:X2 1/VDD:+3V3 2/VSS:GND`], [ref, `${hz}MHz${chance(0.9) ? ` ${esr}Ω` : ''} ${cl}pF`, lib, pins], ['C1', `${cc}pF`, C4, '1:X1 2:GND'], ['C2', `${cc}pF`, C4, '1:X2 2:GND']]), { '+3V3': 3.3 }), say ? { [ref]: { C0: `${c0}pF` } } : {})
  return { b, expect: [ref], bad: { [ref]: pa !== oa ? `${pa} ist kein Anschluss für einen schnellen Quarz` : hz > top ? `${hz} MHz, erlaubt sind ${top}` : min > 1.1 * gm ? `kritische Steilheit ${(min * 1e3).toFixed(2)} mA/V, der Baustein hat ${gm * 1e3}` : (cc / 2 + 2) / cl > 2.2 || cl / (cc / 2 + 7) > 2.2 ? `${cc / 2} pF Last an einem Quarz für ${cl} pF` : undefined }, ...(say && pa === oa && hz <= top && gm >= 1e-3 && ic !== 'XYZ32' && ic !== 'RP2040' && crit < 0.5 * gm && Math.abs(load - cl) < 1.5 && b.footprints[1].value.includes('Ω') ? { good: [ref] } : {}) }
})

// ================================================================ Messeingänge, offener Drain, Bürde
trial('Plus und Minus am Messwiderstand', pairRules, () => {
  const [ic, p, m] = pick([['INA180A1', 'IN+', 'IN-'], ['INA240A1', 'IN+', 'IN-'], ['MAX4080', 'RS+', 'RS-'], ['DRV8323RS', 'SPA', 'SNA'], ['XYZ180', 'IN+', 'IN-'], ['XYZ180', 'INP', 'INN'], ['LM358', 'IN1+', 'IN1-'], ['XYZ180', '3', '4'], ['XYZ180', 'VINP', 'VINN']] as const), r = pick(['1mΩ', '10mΩ', '50mΩ', '0.22', '0.5']), low = chance(0.5), named = chance(0.7), [hot, cold] = low ? ['SH', 'GND'] : [named ? '+12V' : 'EIN', 'LAST'], swap = chance(0.5), [a, b] = swap ? [cold, hot] : [hot, cold], filt = chance(0.3)
  const parts: P[] = [['U1', ic, 'SOIC-8', `1/OUT:MESS 2/GND:GND 5/${p}:${filt ? 'FA' : a} 6/${m}:${filt ? 'FB' : b} 8/VS:+5V`], ['RS1', r, 'R_2512', `1:${hot} 2:${cold}`], low ? ['Q1', 'IRF540N', T220, '1/G:G 2/D:VM 3/S:SH'] : ['J1', 'Klemme', 'TB', '1:LAST 2:GND'], ...(filt ? [['R7', '100', R, `1:${a} 2:FA`], ['R8', '100', R, `1:${b} 2:FB`]] as P[] : [])]
  return { b: volts(schaltung(parts), { '+5V': 5, '+12V': 12 }), expect: ['U1'], bad: { U1: swap ? 'die Eingänge sind vertauscht' : undefined }, ...(!swap && !filt && /INA|MAX|DRV/.test(ic) && (low || named) ? { good: ['U1'] } : {}) }
})
trial('Pull-up an offenem Drain', pairRules, () => {
  const [ic, pin, od] = pick([['DRV8871', 'nFAULT', true], ['XYZ1', 'PGOOD', true], ['XYZ1', 'ALERT', true], ['LM393', 'OUT1', true], ['SN74LVC07A', '1Y', true], ['TP4056', 'STAT', true], ['MCP121', 'RESET', true], ['XYZ1', 'DIAG', true], ['XYZ1', 'FAULTB', true]] as const), pull = pick(['', '+3V3', '+3V3', '+12V', '+5V', 'VUNB', 'GND']), o = pick([1e3, 1e4, 1e5, 1e7]), v: Record<string, number> = { '+3V3': 3.3, '+5V': 5, '+12V': 12 }, twin = chance(0.1), gone = !!pull && chance(0.1)
  const b = unfit(volts(schaltung([['U1', ic, 'SOIC-8', `1/${pin}:NF 2/GND:GND 3/VIN:+12V`], ['U2', 'SN74LVC1G08', 'SOT-23-5', '1/A:NF 2/B:EIN 3/GND:GND 5/VCC:+3V3 4/Y:AUS'], ...(pull ? [['R1', chance(0.05) ? 'xx' : ohms(o), R, `1:NF 2:${pull}`]] as P[] : []), ...(twin ? [['RN1', '10k', 'R_Array', '1:NF 2:XX 3:YY 4:VUNB']] as P[] : [])]), v), gone ? ['R1'] : [])
  return { b, expect: ['U1'], bad: { U1: od && !twin && (gone || !pull || pull === 'GND' || o > 1e6) ? 'High entsteht dort nie' : !gone && pull in v && v[pull] > 5.6 ? `der Eingang bekommt ${v[pull]} V` : undefined }, ...(pull === '+3V3' && !gone && o <= 1e5 && !twin && b.footprints.find(f => f.ref === 'R1')!.value !== 'xx' ? { good: ['U1'] } : {}) }
})
trial('Bürde am Stromwandler', pairRules, () => {
  const [t, i] = pick([['Stromwandler 100A/50mA', 0.05], ['SCT-013-000', 0.05], ['CT 50A/16.6mA', 0.0166], ['Stromwandler', 0.1], ['CT1', 0.05]] as const), o = pick([0, 2.4, 10, 22, 33, 100, 180, 470, 1000]), u = i * Math.SQRT2 * o, gone = o > 0 && chance(0.1)
  const b = unfit(volts(schaltung([['J1', t, 'Klinke', '1:CT1 2:BIAS'], ...(o ? [['R1', ohms(o), R, '1:CT1 2:BIAS']] as P[] : []), ['U1', 'STM32G431CBU6', 'QFN-48', '8/PA0:CT1 1/VDD:+3V3 2/VSS:GND'], ['R2', '10k', R, '1:+3V3 2:BIAS'], ['R3', '10k', R, '1:BIAS 2:GND']]), { '+3V3': 3.3 }), gone ? ['R1'] : [])
  return { b, expect: ['J1'], bad: { J1: !o || gone ? 'keine Bürde' : u > 5.5 ? `${u.toFixed(0)} V an der Bürde` : undefined }, ...(/\d+A\//.test(t) && o && !gone && u < 4 ? { good: ['J1'] } : {}) }
})

// ================================================================ Gleiche Bausteine
trial('Vergleich gleicher Kanäle', channels, () => {
  const n = pick([2, 3, 4]), base = { r: pick([430, 1000, 4700]), c: pick([1e-9, 1e-7]), l: pick([3e3, 3e4]) }, parts: P[] = [], refs: string[] = []; const seen = new Set<string>()
  for (let i = 0; i < n; i++) { const own = { ...base }; if (chance(0.25)) own.r = pick([430, 1000, 4700, 47]); if (chance(0.15)) own.l = pick([3e3, 3e4]); const cap = !chance(0.1); seen.add(`${own.r}|${own.l}|${cap}`)
    refs.push(`U${i + 1}`); parts.push([`U${i + 1}`, 'XYZ8871', 'SO-8', `1/VM:+24V 2/GND:GND 3/ILIM:I${i} 4/REFA:A${i} 5/REFB:B${i} 6/CS:S${i}`], [`R${i}1`, ohms(own.r), R, `1:A${i} 2:B${i}`], [`R${i}2`, ohms(own.l), R, `1:I${i} 2:GND`]); if (cap) parts.push([`C${i}1`, farads(own.c), C, `1:B${i} 2:GND`]) }
  const differ = seen.size > 1, bad = differ ? 'die Bausteine sind verschieden beschaltet' : undefined; return { b: volts(schaltung(parts), { '+24V': 24 }), expect: refs, bad: Object.fromEntries(refs.map(r => [r, bad])), ...(differ ? {} : { good: refs }) }
})

// ================================================================ Kupfer: weniger Fälle, jeder rechnet ein Stromfeld
const FEW = Math.max(20, Math.round(N / 8))
/** IPC-2221 außen, 35 µm: Erwärmung (K) einer langen Bahn der Breite w (mm) */
const ipc = (i: number, w: number) => (i / (0.048 * (w / 0.0254 * 0.035 / 0.0254) ** 0.725)) ** (1 / 0.44)
trial('Engstelle im Laststromweg', bottleneck, () => {
  // Kette aus Stücken verschiedener Breite zwischen zwei Anschlüssen
  const n = pick([1, 2, 3, 4]), y = 25, seg = Array.from({ length: n }, () => ({ w: logBetween(0.6, 20), len: logBetween(3, 60) })), a = pick([1, 2, 4]), z = pick([1.5, 3, 5]), amps = chance(0.75) ? logBetween(1, 60) : 0, small = chance(0.3), t = new Bench(320, 50); let x = 10
  t.part('U1', 'XYZ', 'QFN', x, y, [['1', 'SW', 'PH_A', 0, 0, a, a]]); t.box('PH_A', 'F.Cu', x - 3, y - 6, x + 5, y + 6); x += 5
  for (const s of seg) { t.box('PH_A', 'F.Cu', x - 0.2, y - s.w / 2, x + s.len + 0.2, y + s.w / 2); x += s.len } t.box('PH_A', 'F.Cu', x, y - 6, x + 8, y + 6); t.part('L1', '10uH', 'L', x + 4, y, [['1', '', 'PH_A', 0, 0, z, z], ['2', '', 'AUS', 8, 0, 2, 2]]); if (small) t.part('Q7', 'BSC', 'T', x + 4, y + 4.5, [['5', 'D', 'PH_A', 0, 0, 1, 1]])
  if (amps) t.b.rules = { ...rulesOf(t.b), netCurrent: { PH_A: amps } } as never
  // Nachweislich zu warm: Ein Stück, das mindestens 25 mm lang ist, wird in der Mitte so warm wie eine endlose Bahn; ein kürzeres selbst mit kalten Enden nach Kohlrausch und eigener Kühlung zusammen
  const hot = seg.map(s => { const long = ipc(amps, s.w), neck = amps * 1.85e-5 * s.len / (s.w * 0.035), kohl = neck * neck / (8 * 1.85e-5 * 0.39); return s.len >= 25 && s.len > 6 * s.w ? long : 1 / (1 / Math.max(long, 1e-9) + 1 / Math.max(kohl, 1e-9)) }), worst = Math.max(...hot)
  return { b: t.b, expect: ['U1|L1'], bad: { U1: amps && worst > 26 ? `ein Abschnitt wird ${worst.toFixed(0)} K wärmer` : undefined, L1: amps && worst > 26 ? `ein Abschnitt wird ${worst.toFixed(0)} K wärmer` : undefined, Q7: undefined }, ...(amps && !small && Math.max(...seg.map(s => ipc(amps, Math.min(s.w, a, z)))) < 10 ? { good: ['U1|L1'] } : {}) }
}, FEW, 0.05)
trial('Messabgriff am Messwiderstand', kelvin, () => {
  const o = logBetween(0.5e-3, 0.4), d = between(0, 15), w = pick([3, 6]), src = pick(['Q1', 'J1', 'K1', 'U9', 'Z1']), ic = pick([['INA180A1', 'IN+', 'IN-'], ['XYZ5', 'SENSE', 'X'], ['A4988', 'SENSE1', 'X'], ['UC3843', 'ISENSE', 'X']] as const), t = new Bench(90, 60), tap = 36 - 0.75 - d
  t.part(src, src === 'U9' ? 'DRV8871' : 'Teil', 'X', 17, 30, [['1', src === 'Q1' ? 'S' : src === 'U9' ? 'OUT1' : '1', 'SH', 0, 0, 4, 5], ['2', 'GND', 'GX', 0, -5, 0.6, 0.6], ['3', 'D', 'VM', 0, 6, 2, 2]]).part('RS1', o < 0.1 ? `${+(o * 1e3).toPrecision(3)}mΩ` : ohms(o), 'R_2512', 39, 30, [['1', '', 'SH', -3, 0, 1.5, 3], ['2', '', 'GND', 3, 0, 1.5, 3]]).part('J2', 'Klemme', 'TB', 62, 30, [['1', '', 'GND', 0, 0, 4, 4]])
    .part('U1', ic[0], 'SOT-23-5', 39, 12, [['1', 'OUT', 'MESS', -1, -1.3, 0.6, 1], ['2', 'GND', 'GND', 0, -1.3, 0.6, 1], ['3', ic[1], 'SH', -1, 1.3, 0.6, 1], ...(ic[2] === 'IN-' ? [['4', 'IN-', 'GND', 1, 1.3, 0.6, 1] as [string, string, string, number, number, number, number]] : [])])
    .box('SH', 'F.Cu', 14, 30 - w / 2, 36.75, 30 + w / 2).box('GND', 'F.Cu', 41.2, 27, 66, 33).track('SH', 0.2, [38, 13.3], [38, 18], [tap, 18], [tap, 30 - w / 2 + 0.05]); if (ic[2] === 'IN-') t.track('GND', 0.2, [40, 13.3], [42, 15], [42, 30])
  // Kupfer zwischen Abgriff und Pad, gerade Strecke in voller Flächenbreite: So viel ist es mindestens
  const r = d > 0.5 ? 1.7e-5 * Math.max(0, d - w / 2) / (w * 0.035) : 0; return { b: t.b, expect: ['RS1'], bad: { RS1: r > 0.07 * o ? `${(100 * r / o).toFixed(0)} % des Messwerts entstehen im Kupfer` : undefined }, ...(ic[2] === 'IN-' && o > 0.2 && src === 'Q1' ? { good: ['RS1'] } : {}) }
}, FEW, 0.05)
trial('Breite der HF-Leitung', rfPath, () => {
  const w = pick([0.15, 0.3, 1, 2, 2.9, 3.1, 6]), under = pick(['voll', 'voll', 'halb', 'keine'] as const), len = pick([15, 25, 35]), t = new Bench(); t.b.thickness = 1.6; if (under !== 'keine') t.box('GND', 'B.Cu', under === 'halb' ? 10 + len / 2 : 0, 0, 80, 60)
  t.part('U1', 'MAX-M10S', 'LCC-18', 10, 30, [['11', 'RF_IN', 'HF', 0, 0, 0.8, 0.8], ['12', 'GND', 'GND', 0, 2, 0.8, 0.8]]).part('J1', 'SMA', 'SMA', 10 + len, 30, [['1', 'SIG', 'HF', 0, 0, 1, 1], ['2', 'GND', 'GND', 0, 4, 2, 2]]); if (chance(0.9)) t.track('HF', w, [10, 30], [10 + len, 30])
  // Mikrostreifen nach Wheeler/Hammerstad, FR4 1,55 mm
  const u = w / 1.55, e = 4.4, eff = (e + 1) / 2 + (e - 1) / 2 / Math.sqrt(1 + 12 / u), z = u < 1 ? 60 / Math.sqrt(eff) * Math.log(8 / u + u / 4) : 120 * Math.PI / Math.sqrt(eff) / (u + 1.393 + 0.667 * Math.log(u + 1.444)), refl = Math.abs(Math.sin(2 * Math.PI * 1575e6 * Math.sqrt(eff) / 3e11 * len)) * Math.abs(z / 50 - 50 / z) / 2
  // Die Regel antwortet hier in zwei Themen am selben Baustein: „In Ordnung" für die Bauteilwerte ist nicht gemeint, darum zählt nur, dass zur Breite ein Befund oder ein offener Punkt dasteht
  const seen = rfPathWidth(t.b), why = under !== 'voll' ? 'unter der Leitung fehlt die Masse' : refl > 0.24 ? `${z.toFixed(0)} Ω statt 50 Ω` : undefined; return { b: t.b, expect: ['U1'], bad: { U1: undefined, [seen ? 'nichts' : 'Breite']: why } , ...(!seen && why ? { expect: ['U1', 'Breite'] } : {}) }
}, FEW, 0)
function rfPathWidth(b: Board): boolean { const open: ValueCtx['open'] = []; let hit = false; rfPath({ limits: limitCtx(b), open, isEsd: () => false, add: (_s, r) => { hit ||= r === 'rf-width' } }); return hit || open.some(o => /Wellenwiderstand/.test(o.what)) }
trial('Platz des Temperaturfühlers', sensorPlace, () => {
  const [net, target] = pick([['NTC_FET', 'Q1'], ['TEMP_Q1', 'Q1'], ['TEMP_MOTOR', ''], ['TEMP_ENDSTUFE', 'Q1'], ['OTP', ''], ['TEMP_AKKU', ''], ['NTC_REGLER', ''], ['TEMP_L1', 'L1'], ['NTC_DROSSEL', 'L1']] as const), d = logBetween(3, 95), t = new Bench(140, 60); t.box('GND', 'B.Cu', 0, 0, 140, 60).part('Q1', 'BSC028N06NS', 'TDSON-8_5x6mm', 20, 30, [['1', 'S', 'GND', -2.5, 0, 0.6, 4], ['4', 'G', 'G', -2.5, 3, 0.6, 0.6], ['5', 'D', 'PH', 1, 0, 4, 4.5]]).part('L1', '10uH', 'L_7x7', 20, 12, [['1', '', 'PH', 0, 0, 2, 2], ['2', '', 'AUS', 4, 0, 2, 2]])
  t.part('RT1', '10k NTC', 'R_0603', 20 + d, 30, [['1', '', net, -0.8, 0, 0.8, 0.8], ['2', '', 'GND', 0.8, 0, 0.8, 0.8]]); const far = Math.hypot(d, target === 'L1' ? 18 : 0); return { b: t.b, expect: ['RT1'], bad: { RT1: target ? far > 45 ? `${far.toFixed(0)} mm von ${target} entfernt` : undefined : 'das Ziel ist auf der Platine nicht zu finden' }, ...(target === 'Q1' && d < 7 ? { good: ['RT1'] } : {}) }
}, FEW, 0.05)
trial('Trennstrecke', isoGap, () => {
  const u = pick(['ISO7741', 'XYZ7741', 'π122M31', 'ADUM1201']), gap = logBetween(0.2, 8), deep = chance(0.3), join = pick(['', '', '0', '1M', 'FET']), t = new Bench(80, 60); if (deep) { t.b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; t.b.thickness = 1.6; t.box('GND', 'In1.Cu', 2, 2, 78, 58) }
  t.box('GND', 'F.Cu', 2, 2, 40 - gap / 2, 58).box('GND_ISO', 'F.Cu', 40 + gap / 2, 2, 78, 58).part('U1', u, 'SOIC-16W', 40, 30, [['1', 'VCC1', '+3V3', -4.7, -4, 2, 0.6], ['2', 'GND1', 'GND', -4.7, 0, 2, 0.6], ['3', 'INA', 'TX', -4.7, 4, 2, 0.6], ['16', 'VCC2', '3V3_ISO', 4.7, -4, 2, 0.6], ['15', 'GND2', 'GND_ISO', 4.7, 0, 2, 0.6], ['14', 'OUTA', 'TX_ISO', 4.7, 4, 2, 0.6]])
  if (join === 'FET') t.part('Q9', '2N7002', 'SOT-23', 40, 50, [['1', 'G', 'X', -1, 1, 0.8, 0.8], ['2', 'S', 'GND', -1, -1, 0.8, 0.8], ['3', 'D', 'GND_ISO', 1, 0, 0.8, 0.8]]); else if (join) t.part('R9', join, 'R_0805', 40, 50, [['1', '', 'GND', -1, 0, 1, 1.2], ['2', '', 'GND_ISO', 1, 0, 1, 1.2]])
  // Welche Spannung die Trennung halten soll, sagt die Platine nie: „in Ordnung" wäre immer geraten
  return { b: t.b, expect: ['U1'], bad: { U1: join === '0' || join === 'FET' ? 'die Trennung ist aufgehoben' : 'die Spannung zwischen den Massen ist nicht bekannt' } }
}, FEW, 0)

forgetCatalog()
if (failed) { console.error(`\n${failed} Regeln mit falscher Entwarnung, Schweigen oder Fehlalarm`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
