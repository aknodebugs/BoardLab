// Bausteine rund um Leistungsstufen: Wirkungsrichtung der Gate-Treiber, Ruhepegel der PWM-Controller, eingebaute Totzeit, Verstärkung der
// Strommessverstärker und feste Stromgrenzen. Tabellen je Familie; was nicht darin steht, bleibt „nicht geprüft".
import { catalogNote } from './catalog'
import { gelesen, UNREAD } from './origin'
import { quantities } from '../export/partSpec'
import { withSheet } from '../datasheet/feed'
import type { Footprint } from '../model'

const T = '2026-12-31', les = (doc: string, place: string) => gelesen(doc, place, T)
/** Zwillinge anderer Hersteller und Reihen: gleiche Werte angenommen, aber nur das Blatt des Originals ist gelesen. Solche Werte dürfen warnen, nie entwarnen */
const kin = <T extends { re: RegExp; src: string }>(row: T, re: RegExp, like: string): T[] => [row, { ...row, re, src: `${like} angenommen: ${UNREAD}` }]
/** 1 = der Ausgang folgt dem Eingang, −1 = er steht umgekehrt */
export type Flow = 1 | -1
/** Gate-Treiber für die untere Seite: Wirkungsrichtung der Kanäle A und B. idle: Ausgang bei offenem Eingang low (eingebaute Widerstände) */
export interface DriverRow { re: RegExp; flow: [Flow, Flow]; idle?: boolean; src: string }
const UCC275 = les('TI UCC27523/5/6 (SLUSAQ3H)', 'Tab. „Pin Functions": UCC27523 beide Eingänge invertierend, UCC27525 Kanal A invertierend')
const UCC274 = les('TI UCC27423/4/5 (SLUS545F)', 'Tab. „Ordering Information": UCC27423 beide invertierend, UCC27424 beide nicht, UCC27425 einer von zweien')
const UCC273 = les('TI UCC27323/4/5, UCC37323/4/5 (SLUS492K)', 'Tab. „Ordering Information": …323 beide invertierend, …324 beide nicht, …325 einer von zweien'), TPS28 = les('TI TPS2811/2/3', 'Tab. „Available Options": TPS2811 beide invertierend, TPS2812 beide nicht, TPS2813 einer von zweien')
const LM511 = les('TI LM5110/LM5111', 'Tab. 1 „Configuration Table": -1 beide nicht invertierend, -2 beide invertierend, -3 und -4 Kanal A invertierend'), TC442 = les('Microchip TC4426/27/28 (DS20001422G)', 'Hinweis 1 zu „Package Types": TC4426 beide invertierend, TC4427 beide nicht, TC4428 einer von zweien')
const NCP = les('onsemi NCP81071', 'Tab. „Ordering Information": A beide invertierend, B beide nicht, C einer von zweien'), SAME = `Namensfolge …26 invertierend, …27 nicht invertierend, …28 gemischt, wie bei TC4426/27/28: ${UNREAD}`
const both = (re: RegExp, a: Flow, b: Flow, src: string, idle = false): DriverRow => ({ re, flow: [a, b], src, idle })
export const DRIVERS: DriverRow[] = [
  both(/UCC27523/, -1, -1, UCC275, true), ...kin(both(/UCC27524A/, 1, 1, les('TI UCC27524A (SLUSBP4C)', 'S. 1 und Tab. „Pin Functions": beide nicht invertierend, bei offenem Eingang low'), true), /UCC27524/, 'UCC27524 wie UCC27524A'), both(/UCC27525/, -1, 1, UCC275, true),
  both(/UCC27423/, -1, -1, UCC274), both(/UCC27424/, 1, 1, UCC274), both(/UCC27425/, -1, 1, UCC274), both(/UCC[23]7323/, -1, -1, UCC273), both(/UCC[23]7324/, 1, 1, UCC273), both(/UCC[23]7325/, -1, 1, UCC273),
  both(/UCC[23]7321/, -1, -1, les('TI UCC27321/2, UCC37321/2', 'S. 1: …321 invertierend, …322 nicht invertierend')), both(/UCC[23]7322/, 1, 1, les('TI UCC27321/2, UCC37321/2', 'S. 1: …321 invertierend, …322 nicht invertierend')),
  both(/TPS2811/, -1, -1, TPS28), both(/TPS2812/, 1, 1, TPS28), both(/TPS2813/, -1, 1, TPS28), both(/LM511[01]-1/, 1, 1, LM511), both(/LM511[01]-2/, -1, -1, LM511), both(/LM511[01]-[34]/, -1, 1, LM511),
  both(/TC4426/, -1, -1, TC442), both(/TC4427/, 1, 1, TC442), both(/TC4428/, -1, 1, TC442), both(/TC1426|(?:MIC|IRS?|MAX)4426/, -1, -1, SAME), both(/TC1427|(?:MIC|IRS?|MAX)4427/, 1, 1, SAME), both(/TC1428|(?:MIC|IRS?|MAX)4428/, -1, 1, SAME),
  both(/(?:TC|MIC)4423/, -1, -1, `Reihe TC4423/24/25: ${UNREAD}`), both(/(?:TC|MIC)4424/, 1, 1, `Reihe TC4423/24/25: ${UNREAD}`), both(/(?:TC|MIC)4425/, -1, 1, `Reihe TC4423/24/25: ${UNREAD}`),
  ...kin(both(/TC4429/, -1, -1, les('Microchip TC4420/4429 (DS21419D)', 'S. 1: TC4429 invertierend, TC4420 nicht')), /MIC4429/, 'MIC4429 wie TC4429'), ...kin(both(/TC4420/, 1, 1, les('Microchip TC4420/4429 (DS21419D)', 'S. 1: TC4429 invertierend, TC4420 nicht')), /MIC4420/, 'MIC4420 wie TC4420'),
  ...kin(both(/TC4421/, -1, -1, les('Microchip TC4421/22 (DS20001420F)', 'Tab. „Product Identification": TC4421 invertierend, TC4422 nicht')), /MIC4421/, 'MIC4421 wie TC4421'), ...kin(both(/TC4422/, 1, 1, les('Microchip TC4421/22 (DS20001420F)', 'Tab. „Product Identification": TC4421 invertierend, TC4422 nicht')), /MIC4422/, 'MIC4422 wie TC4422'),
  both(/MCP1406/, -1, -1, les('Microchip MCP1406/07 (DS20002019C)', 'Blockbild: MCP1406 invertierend, MCP1407 nicht')), both(/MCP1407/, 1, 1, les('Microchip MCP1406/07 (DS20002019C)', 'Blockbild: MCP1406 invertierend, MCP1407 nicht')),
  both(/NCP81071A/, -1, -1, NCP), both(/NCP81071B/, 1, 1, NCP), both(/NCP81071C/, -1, 1, NCP), both(/IXDI\d{3}/, -1, -1, `Kennbuchstabe I = invertierend, N = nicht, F = gemischt: ${UNREAD}`), both(/IXDN\d{3}/, 1, 1, `Kennbuchstabe I = invertierend, N = nicht, F = gemischt: ${UNREAD}`)
]
export const driverRow = (text: string): DriverRow | undefined => DRIVERS.find(r => r.re.test(text))

/** PWM-Controller: Pegel der Ausgänge in jeder Pause, bei Abschaltung und Unterspannung */
export interface PwmRow { re: RegExp; out: RegExp; rest: 'L' | 'H'; src: string }
const S25 = `${les('onsemi SG3525A/D Rev. 7', 'S. 1: „NOR logic resulting in a low output for an off-state"')}; ${les('TI UC3525A/UC3527A (SLUS191D)', 'Text zur Ausgangsstufe: UC1525A in der Pause low, UC1527A high')}`, U84 = `${les('onsemi UC3842B/D', 'Tab. „Electrical Characteristics": Output Voltage with UVLO Activated höchstens 1,1 V')}; …44/45: ${les('TI UC384x (SLUS223H)', 'Kap. 7.3.5 „Undervoltage Lockout"')}`, UC28 = les('TI UCC28C4x', 'Tab. „Pin Functions": OUT is actively held low when VDD is below the turn-on threshold')
export const PWM: PwmRow[] = [
  ...kin<PwmRow>({ re: /(?<!\d)(?:SG3|UC[123])525A?(?!\d)/, out: /^OUT(PUT)?_?[AB]$|^[AB]?OUT(PUT)?$|^OUT[12]$/, rest: 'L', src: S25 }, /(?<!\d)(?:SG|KA|CS|IP|NTE)[123]525A?(?!\d)/, 'Ausgänge wie beim SG3525A'), ...kin<PwmRow>({ re: /(?<!\d)(?:SG3|UC[123])527A?(?!\d)/, out: /^OUT(PUT)?_?[AB]$|^[AB]?OUT(PUT)?$|^OUT[12]$/, rest: 'H', src: S25 }, /(?<!\d)(?:SG|KA)[123]527A?(?!\d)/, 'Ausgänge wie beim UC3527A'),
  ...kin<PwmRow>({ re: /UC[123]84[2345](?!\d)/, out: /^OUT(PUT)?$|^VO$/, rest: 'L', src: U84 }, /(?:KA|TL|SG|NCP|CS)[123]?[23]?84[2345](?!\d)/, 'Ausgang wie beim UC384x'), { re: /UCC[23]8C4\d/, out: /^OUT$/, rest: 'L', src: UC28 }
]
export const pwmRow = (text: string): PwmRow | undefined => PWM.find(r => r.re.test(text))

/** Halbbrückentreiber mit eigener Totzeit (s). min: So wenig kann es sein, in der kleinsten Stufe am unteren Ende der Streuung; max: so viel höchstens.
 *  steps: einstellbare Stufen als [Nennwert, zugesicherter Mindestwert]. gate: Der Baustein misst die Gate-Spannung und schaltet erst um, wenn der andere sperrt; so lange wartet er mindestens */
export interface DeadRow { re: RegExp; min: number; max: number; steps?: [number, number][]; gate?: number; /** kleinster Strom (A), mit dem der Treiber das Gate entlädt: Ohne ihn ist die längste Schaltzeit nicht bekannt */ sink?: number; how: string; src: string }
const IR = (doc: string, v: string) => les(`Infineon ${doc}`, `S. 3 „Dynamic Electrical Characteristics": Deadtime ${v} ns`)
const STEPS92: Omit<DeadRow, 're' | 'src'> = { min: 5e-9, max: 155e-9, steps: [[25e-9, 5e-9], [40e-9, 20e-9], [65e-9, 40e-9], [105e-9, 65e-9]], how: 'in der längsten Stufe höchstens' }
export const DEAD: DeadRow[] = [
  { re: /IRS20957/, min: 8e-9, max: 110e-9, steps: [[15e-9, 8e-9], [25e-9, 15e-9], [35e-9, 20e-9], [80e-9, 50e-9]], how: 'in der längsten der vier Stufen höchstens', src: les('Infineon IRS20957S', 'S. 8 „Dynamic Electrical Characteristics": DT1 8/15/22 ns, DT2 15/25/35 ns, DT3 20/35/50 ns, DT4 50/80/110 ns') },
  ...kin<DeadRow>({ re: /AUIRS2092/, ...STEPS92, src: les('Infineon AUIRS2092S', 'S. 9/10: DT1 25, DT2 40, DT3 65, DT4 105 ns, über die Temperatur 5 bis 155 ns') }, /IRS2092/, 'Totzeit wie beim AUIRS2092S'),
  { re: /IRS?2104(?!\d)/, min: 400e-9, max: 650e-9, how: 'höchstens', src: IR('IR2104 (PD60046-S) und IRS2104 (PD60267)', '400/520/650') }, ...kin<DeadRow>({ re: /IRS2103(?!\d)/, min: 400e-9, max: 650e-9, how: 'höchstens', src: IR('IRS2103 (PD60263)', '400/520/650') }, /IR2103(?!\d)/, 'Totzeit wie beim IRS2103'),
  ...kin<DeadRow>({ re: /IRS2109(?!\d)/, min: 400e-9, max: 680e-9, how: 'höchstens', src: IR('IRS2109 (PD60261)', '400/540/680') }, /IR2109(?!\d)/, 'Totzeit wie beim IRS2109'), { re: /IRS?2108(?!\d)/, min: 400e-9, max: 680e-9, how: 'höchstens etwa', src: `Infineon IR2108, Totzeit wie beim IRS2109 angenommen: ${UNREAD}` },
  ...kin<DeadRow>({ re: /IRS2183(?!\d)/, min: 280e-9, max: 520e-9, how: 'höchstens', src: IR('IRS2183 (PD60265)', '280/400/520') }, /IR2183(?!\d)/, 'Totzeit wie beim IRS2183'), ...kin<DeadRow>({ re: /IRS2184(?!\d)/, min: 280e-9, max: 520e-9, how: 'höchstens', src: IR('IRS2184 (PD60252)', '280/400/520') }, /IR2184(?!\d)/, 'Totzeit wie beim IRS2184'),
  { re: /DRV832[03]/, min: 50e-9, max: 400e-9, gate: 500e-9, how: 'in der längsten Stufe', src: les('TI DRV832x (SLVSDJ3D)', 'Kap. 8.3.1.4.2: Totzeit nach gemessener Gate-Spannung; S. 15: TDRIVE ab 500 ns, DEAD_TIME 50 bis 400 ns, Ausführung H fest 100 ns') }
]
export const deadRow = (text: string): DeadRow | undefined => DEAD.find(r => r.re.test(text))

/** Strommessverstärker mit fester Verstärkung (V/V): Reihe, Gruppe im Typ → Verstärkung */
const step = (k: number, l: Record<string, number>) => ({ k, l })
const AMPS: { re: RegExp; g: ReturnType<typeof step>; src: string }[] = [
  { re: /INA[24]?18[01]A(\d)/, g: step(1, { 1: 20, 2: 50, 3: 100, 4: 200 }), src: les('TI INA180/INA181', 'S. 1: A1 20, A2 50, A3 100, A4 200 V/V') }, { re: /INA[24]?240A(\d)/, g: step(1, { 1: 20, 2: 50, 3: 100, 4: 200 }), src: les('TI INA240', 'S. 1: A1 20, A2 50, A3 100, A4 200 V/V') },
  { re: /INA19(?:9)[ABC]?(\d)/, g: step(1, { 1: 50, 2: 100, 3: 200 }), src: les('TI INA199', 'S. 1: x1 50, x2 100, x3 200 V/V') }, { re: /INA1(?:90|86)A(\d)/, g: step(1, { 1: 25, 2: 50, 3: 100, 4: 200, 5: 500 }), src: les('TI INA186/INA190', 'S. 1: A1 25, A2 50, A3 100, A4 200, A5 500 V/V') },
  { re: /INA21([0-5])(?!\d)/, g: step(1, { 0: 200, 1: 500, 2: 1000, 3: 50, 4: 100, 5: 75 }), src: les('TI INA21x', 'S. 1: INA210 200, 211 500, 212 1000, 213 50, 214 100, 215 75 V/V') }
]
export function senseGain(text: string): { gain: number; src: string } | undefined {
  for (const a of AMPS) { const m = a.re.exec(text), g = m && a.g.l[m[a.g.k]]; if (g) return { gain: g, src: a.src } }
  return undefined
}
/** Controller mit fester Stromgrenze am Messeingang (V): kleinste, übliche, größte Schwelle. duty: Er schaltet jeden Puls beim Scheitelwert ab, mit diesem größten Tastgrad */
interface LimitRow { re: RegExp; pin: RegExp; v: [number, number, number]; duty?: (text: string) => number; src: string }
export const LIMIT_PIN: LimitRow[] = [
  ...kin<LimitRow>({ re: /UC[123]84[2345](?!\d)|UCC[23]8C4\d/, pin: /^(ISENSE|CS|IS|I?SENSE|CURRENTSENSE)$/, v: [0.9, 1, 1.1], duty: t => /84[45](?!\d)|C4[145](?!\d)/.test(t) ? 0.5 : 1, src: `${les('onsemi UC3842B/D', 'Tab. „Current Sense Section": Maximum Current Sense Input Threshold 0,9 bis 1,1 V')}; Tastgrad: ${les('TI UC384x (SLUS223H) und UCC28C4x (SLUS458I)', 'jeweils S. 8, Maximum duty cycle: …42/43 und C40/42/43 bis 100 %, …44/45 und C41/44/45 höchstens 50 %')}` }, /(?:KA|TL|SG|NCP|CS)[123]?[23]?84[2345](?!\d)/, 'Schwelle und Tastgrad wie beim UC384x')
]

/** Anlaufeingang der Controller: Ladestrom (A) kleinster, üblicher, größter und Spannungshub (V), über den der Ausgang hochläuft */
export interface SoftRow { re: RegExp; pin: RegExp; i: [number, number, number]; dv: number; src: string }
export const SOFT: SoftRow[] = [
  ...kin<SoftRow>({ re: /(?<!\d)(?:SG3|UC[123])52[57]A?(?!\d)/, pin: /^(SS|SOFT-?_?START|CSS|SOFTSTART)$/, i: [25e-6, 50e-6, 80e-6], dv: 2.5, src: les('onsemi SG3525A/D Rev. 7 und TI UC3525A (SLUS191D)', 'Soft-Start Current 25/50/80 µA; Hub etwa 2,5 V des Dreiecks (Richtwert)') }, /(?<!\d)(?:SG|KA)[123]52[57]A?(?!\d)/, 'Ladestrom wie beim SG3525A'),
  ...kin<SoftRow>({ re: /AP64501/, pin: /^SS$/, i: [4e-6, 4e-6, 4e-6], dv: 0.8, src: les('Diodes AP64501', 'Kap. 11 „Programming Soft-Start Time": 4 µA, 0,8 V') }, /AP64[1-5]0[0-9]/, 'Anlaufeingang wie beim AP64501'), ...kin<SoftRow>({ re: /LMR14030/, pin: /^SS(\/TRK)?$/, i: [3e-6, 3e-6, 3e-6], dv: 0.75, src: les('TI LMR14030', 'Gl. 4: 3 µA, 0,75 V') }, /LMR140[2-5]0/, 'Anlaufeingang wie beim LMR14030'),
  ...kin<SoftRow>({ re: /TPS54331/, pin: /^SS$/, i: [2e-6, 2e-6, 2e-6], dv: 0.8, src: les('TI TPS54331 (SLVS839H)', 'Gl. 3: 2 µA, 0,8 V') }, /TPS54332/, 'Anlaufeingang wie beim TPS54331'), { re: /LM2?5116/, pin: /^SS$/, i: [8e-6, 11e-6, 14e-6], dv: 1.215, src: les('TI LM5116 und LM25116 (SNVS509F)', 'Tab. „Electrical Characteristics": SS Current Source 8 bis 14 µA, Referenz 1,215 V') },
  { re: /LM5117/, pin: /^SS$/, i: [7e-6, 10e-6, 12e-6], dv: 0.8, src: les('TI LM5117', 'Tab. „Electrical Characteristics": SS current source 7 bis 12 µA, 0,8 V') }
]

/** Gate-Ladung (C, bei Ugs in V) und Eingangskapazität (F) eines MOSFETs aus dem geladenen Datenblatt (Höchstwert der Ladung), sonst aus dem Katalogtext des bestellten Teils */
export function gateCharge(f: Pick<Footprint, 'props'> & Partial<Pick<Footprint, 'ref' | 'value' | 'lib' | 'pads'>>): { qg: number; at: number; ciss?: number; vth?: number; src: string } | undefined {
  const s = f.ref !== undefined && f.value !== undefined && f.lib !== undefined ? withSheet({ ...f, ref: f.ref, value: f.value, lib: f.lib }, undefined)?.gate : undefined
  if (s) return { qg: s.qg, at: s.at, ...(s.ciss ? { ciss: s.ciss } : {}), ...(s.vth ? { vth: s.vth } : {}), src: s.from }
  const n = catalogNote(f), t = n?.descr ?? ''; if (!n || !/MOSFET/i.test(`${n.category} ${t}`)) return undefined
  const m = /(\d+(?:\.\d+)?)\s*(n|u|µ)C@(\d+(?:\.\d+)?)V/i.exec(t); if (!m) return undefined
  // Genannt sind Ciss, Coss und Crss ohne Namen; die größte ist immer die Eingangskapazität
  const caps = quantities(t.replace(/\S*@\S*/g, ' '), 'F').map(x => x.v).filter(v => v > 0 && v < 1e-6)
  // Ohne Bedingung stehen nur Sperrspannung und Schwelle (Höchstwert) da; ± ist die Gate-Grenze
  const v = quantities(t.replace(/\S*@\S*/g, ' ').replace(/±\S+/g, ' '), 'V').map(x => x.v).filter(x => x > 0.3 && x < 7)
  return { qg: +m[1] * (m[2] === 'n' ? 1e-9 : 1e-6), at: +m[3], ...(caps.length ? { ciss: Math.max(...caps) } : {}), ...(v.length ? { vth: Math.min(...v) } : {}), src: `Gate-Ladung aus dem Katalogtext von ${n.code}` }
}
/** Kapazität eines Schutzbauteils (F) aus dem Katalogtext: die einzige Farad-Angabe darin */
export function clampFarad(f: Pick<Footprint, 'props'>): { farad: number; src: string } | undefined {
  const n = catalogNote(f), t = n?.descr ?? ''; if (!n || !/ESD|TVS|Diode/i.test(`${n.category} ${t}`)) return undefined
  const l = quantities(t.replace(/\S*@\S*/g, ' '), 'F').map(x => x.v).filter(v => v > 0 && v < 1e-6); return l.length === 1 ? { farad: l[0], src: `Kapazität aus dem Katalogtext von ${n.code}` } : undefined
}
/** Nennleistung eines Messwiderstands (W) aus dem Katalogtext; die Bauform allein sagt bei Metallstreifen zu wenig */
export function shuntWatts(f: Pick<Footprint, 'props'>): { w: number; src: string } | undefined {
  const n = catalogNote(f), m = n && /(?<![\d.])(\d+(?:\.\d+)?)\s*(m?)W(?![a-z])/.exec(n.descr ?? ''); return m && /Resistor|Shunt/i.test(`${n.category} ${n.descr}`) ? { w: +m[1] * (m[2] ? 1e-3 : 1), src: `Nennleistung aus dem Katalogtext von ${n.code}` } : undefined
}
/** Komparatoren mit genormter Belegung: Pins (Eingang +, Eingang −) im 8- bzw. 14-poligen Gehäuse (TI SLCS005, SLCS006, SLCS007) */
const PAIRS: [RegExp, number, [string, string][]][] = [
  [/(?<![A-Z0-9])LM(?:[123]39|2901)(?!\d)/, 14, [['5', '4'], ['7', '6'], ['9', '8'], ['11', '10']]], [/(?<![A-Z0-9])(?:LM(?:[123]93|2903)|TLV?(?:2903|393)|TL331)(?!\d)/, 8, [['3', '2'], ['5', '6']]], [/(?<![A-Z0-9])LM[123]11(?!\d)/, 8, [['2', '3']]]
]
/** Ausgangspin zum Eingang + (LM339: 2, 1, 14, 13; LM393: 1, 7; LM311: 7) */
const OUTS: [RegExp, Record<string, string>][] = [[PAIRS[0][0], { 5: '2', 7: '1', 9: '14', 11: '13' }], [PAIRS[1][0], { 3: '1', 5: '7' }], [PAIRS[2][0], { 2: '7' }]]
export const compareOut = (text: string, plus: string): string | undefined => OUTS.find(([re]) => re.test(text))?.[1][plus]
export function comparePins(text: string, nums: string[]): [string, string][] { const w = PAIRS.find(([re]) => re.test(text)); return w && nums.filter(n => /^\d+$/.test(n)).length === w[1] ? w[2] : [] }
/** Referenzausgänge der Controller (V): kleinster, üblicher, größter Wert */
interface RefRow { re: RegExp; pin: RegExp; v: [number, number, number]; src: string }
const REF_OUT: RefRow[] = [
  ...kin<RefRow>({ re: /(?<!\d)SG352[57]A?(?!\d)/, pin: /^V?REF$/, v: [5, 5.1, 5.2], src: les('onsemi SG3525A/D Rev. 7', 'Tab. „Reference Section": 5,00 bis 5,20 V') }, /(?<!\d)(?:SG|UC|KA)[123]52[57]A?(?!\d)/, 'Referenz wie beim SG3525A'), ...kin<RefRow>({ re: /UC[123]84[2345](?!\d)/, pin: /^V?REF$/, v: [4.9, 5, 5.1], src: les('onsemi UC3842B/D und TI UC384x (SLUS223H)', 'Referenz 4,9 bis 5,1 V') }, /(?:KA|TL|SG|NCP|CS)[123]?[23]?84[2345](?!\d)|UCC[23]8C4\d/, 'Referenz wie beim UC384x'),
  ...kin<RefRow>({ re: /TL494/, pin: /^V?REF$/, v: [4.75, 5, 5.25], src: les('TI TL494', 'Tab. „Reference Section": 4,75 bis 5,25 V') }, /TL594|KA7500/, 'Referenz wie beim TL494')
]
export const refOut = (text: string, pin: string) => REF_OUT.find(r => r.re.test(text) && r.pin.test(pin.replace(/[\s_]/g, '')))
/** Induktivität einer Spule (H) aus dem Katalogtext, wenn im Wert nur die Teilenummer steht */
export function catalogHenry(f: Pick<Footprint, 'props'>): number | undefined {
  const n = catalogNote(f), l = n && /Inductor|Ferrite/i.test(`${n.category} ${n.descr}`) ? quantities((n.descr ?? '').replace(/\S*@\S*/g, ' '), 'H').map(x => x.v).filter(v => v > 0) : []; return l.length === 1 ? l[0] : undefined
}
/** Mehrfach-Operationsverstärker, Komparatoren und Logik: Jeder Teil hat seine eigene Aufgabe, gleich beschaltet sind sie nur zufällig */
export const SINGLES = /(?<![A-Z0-9])(TL0[678]\d|TLC?27\d|TLV\d{4}|LM(1|2|3)(24|58|39|93)|LM290[1-4]|NE553[24]|OPA\d|MCP6\d{2,3}|AD8\d{3}|LMV\d|RC4558|NJM\d|TS\d{3}|SN?74|CD4\d{3}|74[A-Z]|HEF4|ULN2)/
export const isSingles = (t: string, pins: string[]) => SINGLES.test(t) || pins.length <= 14 && pins.some(r => /^(\d?IN\d?[A-D]?\+|\+IN[A-D]?)$/.test(r)) && pins.some(r => /^(\d?OUT\d?[A-D]?)$/.test(r))
