// Lastausgänge: Low-Side (N-MOSFET schaltet Minus) und High-Side (P-MOSFET schaltet Plus, Lasten an gemeinsamer Masse).
// Hier stehen die Bauteildaten mit Quelle, die Auslegung (Gate-Spannung, Einschaltwiderstand, Verlustleistung, Erwärmung,
// Schaltzeiten, höchste sinnvolle PWM-Frequenz) und die Bausteine dazu. plan.ts und requirements.ts rechnen mit denselben
// Funktionen, damit Text, Prüfung und Schaltung zusammenpassen. Nichts ist geschätzt, was im Datenblatt steht; was
// angenommen ist, heißt hier ausdrücklich „Annahme" und steht so auch im Entscheidungstext.
// Bewusst ohne Import aus requirements.ts/plan.ts (die lesen von hier).
import { BLOCKS, type BlockNet, type BlockPart, type CircuitBlock } from '../schematic/blocks'
import { R0603 } from './extras'

const R = 'Resistor_SMD:R_0603_1608Metric', R12 = 'Resistor_SMD:R_1206_3216Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric'
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const lcscR = (v: number) => R0603.find(([x]) => x === v)![1]
const ohm = (v: number) => v >= 1000 ? (v % 1000 ? `${v / 1000}`.replace('.', 'k') : `${v / 1000}k`) : `${v}`

/**
 * P-Kanal-MOSFET für High-Side und Verpolschutz bei großem Strom. Werte aus dem Datenblatt Vishay SUD50P04-08
 * (Dok. 65594, Rev. B): UDS −40 V, UGS ±20 V, RDS(on) höchstens 8,1 mΩ bei −10 V und 11,7 mΩ bei −4,5 V, Schwelle
 * −1,0 … −2,5 V, Gate-Ladung 106 nC typ. / 159 nC max. (bei −10 V), Gate-Drain-Ladung 27 nC typ., RthJA 50 K/W auf
 * 1 Zoll² Kupfer (FR-4), Sperrschicht bis 150 °C. Symbol und Footprint stehen in der KiCad-Bibliothek; eine geprüfte
 * LCSC-Nummer gibt es nicht (im JLC-Sortiment der Bibliothek ist kein MOSFET im TO-252).
 */
export const PFET = {
  type: 'SUD50P04-08', symbol: 'Transistor_FET:SUD50P04-08', footprint: 'Package_TO_SOT_SMD:TO-252-2',
  vds: 40, vgsMax: 20, rds10: 0.0081, rds45: 0.0117, vthMin: 1.0, vthMax: 2.5, qg: 106e-9, qgMax: 159e-9, qgd: 27e-9, rthJA: 50, tjMax: 150,
  source: 'Datenblatt Vishay SUD50P04-08 (Dok. 65594, Rev. B)'
} as const
/** Annahme: RDS(on) bei heißer Sperrschicht rund 1,5-fach (Kennlinie „On-Resistance vs. Junction Temperature" des Datenblatts, normiert). */
export const RDS_HOT = 1.5
/** Gate-Drain-Ladung: Das Datenblatt nennt nur den typischen Wert – Zuschlag wie bei der Gesamtladung (159/106). */
const QGD_MARGIN = PFET.qgMax / PFET.qg
/**
 * Kupferfläche an der Kühlfahne (cm²), mit der der Plan rechnet: so viel legt das automatische Layout je Schalter etwa an
 * (Ausgangsfläche oben). Nach dem Layout wird mit der gemessenen Fläche nachgerechnet (pfetRth, Session.autoPlace).
 */
export const COOL_CM2 = 1.5
/**
 * Wärmewiderstand Sperrschicht–Umgebung (K/W) des TO-252 je nach Kupferfläche an der Kühlfahne. Gesichert ist nur der
 * Datenblattwert: 50 K/W auf 1 Zoll² (6,45 cm²). Für kleinere Flächen ANNAHME (übliche Werte für TO-252 auf FR-4): rund
 * 80 K/W, wenn nur das Lötpad Kupfer hat (bis 0,5 cm²), dazwischen linear. Mehr Fläche als 1 Zoll² zählt nicht besser.
 */
export function pfetRth(cm2: number = COOL_CM2): number {
  const t = Math.min(1, Math.max(0, (6.45 - cm2) / (6.45 - 0.5)))
  return Math.round(PFET.rthJA + 30 * t)
}
/** Zugelassene Erwärmung der Sperrschicht über die Umgebung (K) – lässt Reserve für kleinere Kupferflächen und ein Gehäuse. */
export const DT_MAX = 40
/** Spannungsreserve: Bauteile werden nur bis 80 % ihrer Grenzspannung betrieben. */
export const V_DERATE = 0.8
/**
 * Gate-Treiber MCP1415 (invertierend, SOT-23-5) für PWM: Versorgung 4,5–18 V, Eingang mit TTL-Schwellen (High ab 2,4 V –
 * passt zu 3,3-V-Pins), Spitzenstrom 1,5 A, Ausgangswiderstand im einstelligen Ohm-Bereich (hier mit 8 Ω gerechnet).
 * Quelle: Datenblatt Microchip MCP1415/16 (DS20002092) und KiCad-Symbol Driver_FET:MCP1415 (Pinfolge NC, VDD, IN, GND, OUT).
 * Nicht die Variante MCP1415R bestellen – sie hat eine andere Pinfolge. Keine geprüfte LCSC-Nummer.
 */
export const GATE_DRIVER = { type: 'MCP1415', symbol: 'Driver_FET:MCP1415', footprint: 'Package_TO_SOT_SMD:SOT-23-5', vddMin: 4.5, vddMax: 18, vih: 2.4, rOut: 8, source: 'Datenblatt Microchip MCP1415/16 (DS20002092)' } as const
/** Gate-Widerstand zwischen Treiber und MOSFET (Ω). */
const RG = 22
/** PWM-Frequenz, für die die Schaltverluste im Text gerechnet werden (Hz) – Vorgabe vieler Controller (ESP8266: 1 kHz). */
export const F_PWM = 1000

/** Größter Eingang, an dem der High-Side-Schalter arbeiten darf: UDS mit Reserve. */
export const HIGHSIDE_VMAX = PFET.vds * V_DERATE
/** Größter Eingang für PWM am High-Side-Schalter: Versorgung des Gate-Treibers (18 V) und UGS (±20 V), beides mit Reserve. */
export const HIGHSIDE_PWM_VMAX = Math.min(PFET.vgsMax * V_DERATE, 16)
/** Kleinster Eingang: Darunter erreicht das Gate keine 4,5 V (kleinste Spannung, für die das Datenblatt RDS(on) nennt). */
export const HIGHSIDE_VMIN = 5

/** Höchstwert von RDS(on) bei der Gate-Spannung vgs (V, Betrag): zwischen den beiden Datenblattwerten linear – auf der sicheren Seite. */
export function pfetRds(vgs: number): number | undefined {
  if (vgs >= 10) return PFET.rds10
  if (vgs < 4.5) return undefined
  return PFET.rds45 - (PFET.rds45 - PFET.rds10) * (vgs - 4.5) / 5.5
}

export interface HighSideDesign {
  /** driver = Gate-Treiber MCP1415 (PWM), discrete = NPN-Pegelwandler mit Pull-up (nur Ein/Aus) */
  kind: 'driver' | 'discrete'
  /** Z-Diode 10 V zwischen Gate und Source (Eingang über 16 V) */
  clamp: boolean
  /** Pull-up Gate–Source (Ω) und – mit Z-Diode – der Widerstand zum Pegelwandler (Ω, 1206) */
  rPull: number; rSer?: number
  /** Verlust im Widerstand rSer beim höchsten Eingang (W) */
  pSer?: number
  /** Gate-Source-Spannung (Betrag) beim kleinsten und größten Eingang (V) */
  vgsMin: number; vgsMax: number
  /** RDS(on) (Höchstwert, kalt) bei vgsMin (Ω) */
  rds: number
  /** Leitverlust bei heißer Sperrschicht (W) */
  pCond: number
  /** Ein- und Ausschaltzeit im ungünstigen Fall (s) */
  tOn: number; tOff: number
  /** Schaltverlust je Periode (J) und bei F_PWM (W; 0 ohne PWM) */
  eSw: number; pSw: number
  /** Verlust gesamt (W) und Erwärmung über die Umgebung (K) auf 1 Zoll² Kupfer */
  pTot: number; dT: number
  /** höchste sinnvolle PWM-Frequenz (Hz); 0 = nicht für PWM */
  fMax: number
  /** Gründe, warum es so nicht geht (leer = in Ordnung) */
  problems: string[]
}

const pick0603 = (minOhm: number) => (R0603.find(([v]) => v >= minOhm) ?? R0603[R0603.length - 1])[0]
/** Auf eine gültige Ziffer abrunden (4300 → 4000) – für Frequenzangaben. */
const floor1 = (v: number) => { if (!(v > 0)) return 0; const p = 10 ** Math.floor(Math.log10(v)); return Math.floor(v / p) * p }

/**
 * Auslegung des High-Side-Schalters für einen Eingang vMin–vMax (V), amps je Ausgang (A) und – bei pwm – die PWM-Frequenz F_PWM.
 * Schaltverluste im ungünstigen Fall: Der Strom fließt voll, während die Spannung umschaltet (½ · U · I · t je Flanke); die
 * Umschaltzeit ist die Gate-Drain-Ladung (mit Zuschlag) geteilt durch den Gate-Strom bei der kleinsten Schwellenspannung.
 */
export function highSideDesign(vMin: number, vMax: number, amps: number, pwm: boolean): HighSideDesign {
  const problems: string[] = []
  const kind: HighSideDesign['kind'] = pwm ? 'driver' : 'discrete'
  const qgd = PFET.qgd * QGD_MARGIN
  let clamp = false, rPull = 10000, rSer: number | undefined, vgsMin: number, vgsMax: number, tOn: number, tOff: number
  if (vMax > HIGHSIDE_VMAX) problems.push(`Eingang bis ${de(vMax)} V: Der ${PFET.type} sperrt ${PFET.vds} V; mit 20 % Reserve sind höchstens ${de(HIGHSIDE_VMAX)} V zulässig.`)
  if (kind === 'driver') {
    // Treiber an der Lastspannung: Gate schwingt zwischen 0 V (ein) und Eingang (aus)
    vgsMin = vMin; vgsMax = vMax
    if (vMax > HIGHSIDE_PWM_VMAX) problems.push(`PWM am High-Side-Schalter geht nur bis ${de(HIGHSIDE_PWM_VMAX)} V Eingang: Der Gate-Treiber ${GATE_DRIVER.type} verträgt höchstens ${GATE_DRIVER.vddMax} V, das Gate des ${PFET.type} ±${PFET.vgsMax} V. Bei ${de(vMax)} V entweder ohne PWM schalten (nur ein/aus) oder Minus schalten (Low-Side).`)
    if (vMin < Math.max(GATE_DRIVER.vddMin, HIGHSIDE_VMIN)) problems.push(`Eingang ab ${de(vMin)} V: Der Gate-Treiber ${GATE_DRIVER.type} braucht mindestens ${de(Math.max(GATE_DRIVER.vddMin, HIGHSIDE_VMIN))} V.`)
    // Einschalten: Treiber zieht das Gate über RG nach Masse; Ausschalten: er drückt es über RG an den Eingang
    tOn = qgd / (Math.max(vMin - (PFET.vthMax + 0.3), 0.5) / (RG + GATE_DRIVER.rOut))
    tOff = qgd / (PFET.vthMin / (RG + GATE_DRIVER.rOut))
  } else {
    // NPN zieht das Gate nach Masse (UCE rund 0,2 V); über 16 V begrenzt eine Z-Diode 10 V, davor ein Widerstand (1206)
    clamp = vMax > PFET.vgsMax * V_DERATE
    if (clamp) {
      rPull = 1800
      rSer = [2000, 4700].find(r => (vMax - 10.2) ** 2 / r <= 0.15) ?? 4700
      const div = (v: number) => Math.min(10, (v - 0.2) * rPull / (rPull + rSer!))
      vgsMin = div(vMin); vgsMax = div(vMax)
    } else {
      // Pull-up so, dass er im eingeschalteten Zustand höchstens 60 mW umsetzt (0603: 100 mW)
      rPull = pick0603(Math.max(1000, vMax * vMax / 0.06))
      vgsMin = vMin - 0.2; vgsMax = vMax - 0.2
    }
    // Einschalten über den Transistor (mit Z-Diode über rSer), Ausschalten nur über den Pull-up
    tOn = qgd / (rSer ? Math.max(vMin - 0.2 - (PFET.vthMax + 0.3), 0.5) / rSer : 0.05)
    tOff = qgd / (PFET.vthMin / rPull)
  }
  const rds = pfetRds(vgsMin)
  if (rds === undefined) problems.push(`Am Gate liegen nur ${de(vgsMin)} V an; das Datenblatt des ${PFET.type} nennt RDS(on) erst ab 4,5 V – für diesen Eingang ist der Schalter nicht ausgelegt.`)
  const pCond = amps * amps * (rds ?? PFET.rds45) * RDS_HOT
  const eSw = 0.5 * vMax * amps * (tOn + tOff)
  const pSw = pwm ? eSw * F_PWM : 0
  const rth = pfetRth(), pTot = pCond + pSw, dT = pTot * rth
  // höchste sinnvolle Frequenz: Schaltverluste höchstens so groß wie die Leitverluste, Flanken höchstens 1 % der Periode,
  // und die Erwärmung bleibt unter DT_MAX
  const fMax = kind !== 'driver' || !(eSw > 0) ? 0 : floor1(Math.min(pCond / eSw, 0.01 / (tOn + tOff), Math.max(0, DT_MAX / rth - pCond) / eSw))
  if (dT > DT_MAX) problems.push(`${de(amps)} A je Ausgang: ${de(pTot, 2)} W Verlust erwärmen den ${PFET.type} um rund ${de(dT, 0)} K (zugelassen ${DT_MAX} K; gerechnet mit ${rth} K/W für rund ${de(COOL_CM2)} cm² Kupfer an der Kühlfahne).`)
  return { kind, clamp, rPull, ...(rSer ? { rSer, pSer: (vMax - 10.2) ** 2 / rSer } : {}), vgsMin, vgsMax, rds: rds ?? PFET.rds45, pCond, tOn, tOff, eSw, pSw, pTot, dT, fMax, problems }
}

/** Größter Strom je High-Side-Ausgang (A, in Schritten von 0,5 A), bei dem die Erwärmung unter DT_MAX bleibt; 0 = bei diesem Eingang gar nicht. */
export function highSideMaxAmps(vMin: number, vMax: number, pwm: boolean): number {
  let best = 0
  for (let a = 0.5; a <= 20; a += 0.5) { if (highSideDesign(vMin, vMax, a, pwm).problems.length) break; best = a }
  return best
}

/** Freilaufdiode nach Laststrom: Schottky 40 V im SMA-Gehäuse (LCSC-Nummern aus dem JLC-Sortiment der Bibliothek). */
export function flybackDiode(amps: number): { type: string; symbol: string; lcsc: string; amps: number; vrrm: number } {
  if (amps <= 1) return { type: 'SS14', symbol: 'Diode:SS14', lcsc: 'C2480', amps: 1, vrrm: 40 }
  if (amps <= 3) return { type: 'SS34', symbol: 'Diode:SS34', lcsc: 'C8678', amps: 3, vrrm: 40 }
  return { type: 'SS54', symbol: 'Device:D_Schottky', lcsc: 'C22452', amps: 5, vrrm: 40 }
}

/** Art der Last: induktiv (Spule, Motor – braucht eine Freilaufdiode), ohmsch (LED, Heizung, Lampe) oder nicht erkennbar. */
export type LoadKind = 'inductive' | 'resistive' | 'unknown'
const INDUCTIVE = /relais|relay|ventil|valve|solenoid|spule|sch(?:ü|ue)tz|motor|pumpe|pump|l(?:ü|u)fter|\bfans?\b|summer|t(?:ü|u)r(?:ö|o)ffner|magnet|hubmagnet|aktor|induktiv/
const RESISTIVE = /\bleds?\b|led-|dimm|streifen|strip|str(?:a|ä)ng|leuchte|lampe|lamp|licht|strahler|heiz|heater|ohmsch/
/** Lastart aus dem Auftragstext: Nennt er etwas Induktives, gilt induktiv (auch neben LEDs); nur Ohmsches → ohmsch. */
export function loadKind(text: string): LoadKind {
  const t = text.toLowerCase()
  return INDUCTIVE.test(t) ? 'inductive' : RESISTIVE.test(t) ? 'resistive' : 'unknown'
}

/**
 * Low-Side-Schalter (AO3400A im SOT-23, bis 3 A): wie der Baustein „lowside", die Freilaufdiode aber nur bei induktiver
 * oder unbekannter Last und nach dem Strom gewählt (SS14 bis 1 A, SS34 bis 3 A).
 */
export function lowsideBlock(amps: number, kind: LoadKind): CircuitBlock {
  const b = BLOCKS.find(x => x.id === 'lowside')!
  if (kind === 'resistive') return {
    ...b, title: 'Lastschalter (N-MOSFET, ohne Freilaufdiode)', descr: 'Schaltet eine ohmsche Last (LED-Streifen, Lampe, Heizung) gegen Masse; Ansteuerung direkt vom 3,3-V-Pin.',
    parts: b.parts.filter(p => p.key !== 'D'),
    nets: b.nets.filter(n => n.name !== 'V_LOAD').map(n => n.name === 'LOAD_N' ? { ...n, pins: n.pins.filter(p => p !== 'D.A') } : n),
    notes: ['Ohne Freilaufdiode: nur für ohmsche Lasten. Kommt später eine Spule (Relais, Ventil, Motor) an den Ausgang, gehört eine Diode direkt an die Last.', ...b.notes.slice(1)]
  }
  const d = flybackDiode(amps)
  return d.type === 'SS14' ? b : { ...b, title: `Lastschalter mit Freilaufdiode ${d.type} (N-MOSFET)`, parts: b.parts.map(p => p.key === 'D' ? { ...p, symbol: d.symbol, value: d.type, lcsc: d.lcsc } : p) }
}

/**
 * Pufferkondensatoren für getaktete Lasten: Aluminium-Elko SMD 6,3 × 7,7 mm, je Nennspannung die in dieser Baugröße
 * übliche Kapazität. Richtwerte – keine geprüfte LCSC-Nummer, Typ vor der Bestellung zuordnen (kleiner ESR).
 */
export const LOAD_CAPS = [
  { value: '220µF/25V', uf: 220, volts: 25 },
  { value: '100µF/35V', uf: 100, volts: 35 },
  { value: '47µF/50V', uf: 47, volts: 50 }
] as const
/** Pufferkondensator an der Lastversorgung (V_LOAD gegen Masse), dicht an den Schaltern. Pluspol = Pad 1. */
export function loadCapBlock(c: typeof LOAD_CAPS[number]): CircuitBlock {
  return {
    id: 'loadcap', title: `Pufferkondensator ${c.value} der Lastversorgung`,
    descr: 'Elko an der Lastversorgung: liefert die Stromsprünge beim Takten (PWM), damit sie nicht über die ganze Zuleitung fließen.',
    parts: [{ key: 'C', symbol: 'Device:C', value: c.value, footprint: 'Capacitor_SMD:CP_Elec_6.3x7.7', at: [0, 0], board: [0, 0, 0] }],
    nets: [{ name: 'V_LOAD', kind: 'port', pins: ['C.1'], descr: 'Plus der Lastversorgung (Pluspol des Elkos)' }, { name: 'GND', kind: 'power', pins: ['C.2'] }],
    notes: [`Elko ${c.value}, 6,3 × 7,7 mm, kleiner ESR: Pluspol an Pad 1 (im Bestückungsdruck markiert). Richtwert – bei langer Zuleitung größer wählen.`]
  }
}

/**
 * High-Side-Schalter: P-MOSFET SUD50P04-08 (TO-252) in der Plusleitung, Source am Eingang, Drain zur Last. Lasten hängen
 * mit Minus an der gemeinsamen Masse. Ein = High am Steuereingang; ein 10-kΩ-Widerstand hält den Eingang beim Start auf Low.
 * driver: Gate-Treiber MCP1415 (invertierend) an der Lastspannung, 22 Ω zum Gate – für PWM. Seine Versorgung ist ein eigenes
 * Netz (V_DRV): Speist der Plan die Lasten vor dem Verpolschutz, hängt der Treiber dahinter und überlebt eine Verpolung.
 * discrete: NPN MMBT3904 zieht das Gate nach Masse, ein Pull-up schaltet aus – nur für Ein/Aus; über 16 V mit Z-Diode 10 V.
 * Die Freilaufdiode (Masse → Ausgang) kommt nur bei induktiver oder unbekannter Last dazu.
 */
export function highsideBlock(d: HighSideDesign, amps: number, kind: LoadKind): CircuitBlock {
  const parts: BlockPart[] = [
    // ohne LCSC-Nummer: kein MOSFET im TO-252 im JLC-Sortiment der Bibliothek – vor der Bestellung zuordnen
    { key: 'Q', symbol: PFET.symbol, value: PFET.type, footprint: PFET.footprint, at: [0, 0], board: [0, 0, 0] },
    { key: 'R1', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-24, 6], board: [-15, 1.8, 90] }
  ]
  const nets: BlockNet[] = []
  const vload = ['Q.S'], gnd = ['R1.2'], gate = ['Q.G'], out = ['Q.D'], vdrv: string[] = []
  const notes: string[] = []
  if (d.kind === 'driver') {
    parts.push(
      // ohne LCSC-Nummer: nicht im JLC-Sortiment der Bibliothek. MCP1415 (nicht MCP1415R – andere Pinfolge)
      { key: 'U', symbol: GATE_DRIVER.symbol, value: GATE_DRIVER.type, footprint: GATE_DRIVER.footprint, at: [-14, 0], board: [-9.6, 0, 0] },
      { key: 'R2', symbol: 'Device:R', value: String(RG), footprint: R, lcsc: 'C23345', at: [-6, -1], rot: 90, board: [-13.2, -1.8, 90] },
      { key: 'R3', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-4, -6], board: [-15, -1.8, 90] },
      { key: 'C', symbol: 'Device:C', value: '1µF', footprint: C6, lcsc: 'C15849', at: [-10, -7], board: [-13.2, 1.8, 90] }
    )
    vload.push('R3.1'); vdrv.push('U.Vdd', 'C.1'); gnd.push('U.GND', 'C.2'); gate.push('R2.2', 'R3.2')
    nets.push(
      { name: 'SW_IN', kind: 'port', pins: ['U.IN', 'R1.1'], descr: 'Steuersignal (High = ein), PWM' },
      { name: 'HS_DRV', kind: 'local', pins: ['U.~{OUT}', 'R2.1'] }
    )
    notes.push(
      `Gate-Treiber ${GATE_DRIVER.type} (invertierend) an der Lastspannung: High am Eingang zieht das Gate nach Masse (ein), Low legt es an Plus (aus). Der 10-kΩ-Widerstand am Eingang hält den Ausgang aus, solange der Mikrocontroller startet.`,
      `Schaltzeiten im ungünstigen Fall: ein ${de(d.tOn * 1e6, 1)} µs, aus ${de(d.tOff * 1e6, 1)} µs (Gate-Drain-Ladung ${de(PFET.qgd * QGD_MARGIN * 1e9, 0)} nC über ${RG} Ω). Sinnvoll bis rund ${de(d.fMax, 0)} Hz PWM.`,
      `${GATE_DRIVER.type}T-E/OT bestellen (SOT-23-5) – die Variante ${GATE_DRIVER.type}R hat eine andere Pinfolge. 1 µF dicht an VDD/GND des Treibers.`
    )
  } else {
    parts.push(
      { key: 'T', symbol: 'Transistor_BJT:MMBT3904', value: 'MMBT3904', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C20526', at: [-14, 2], board: [-9.6, 0, 0] },
      { key: 'R2', symbol: 'Device:R', value: '1k', footprint: R, lcsc: 'C21190', at: [-20, 2], rot: 90, board: [-13.2, 1.8, 90] },
      { key: 'R3', symbol: 'Device:R', value: ohm(d.rPull), footprint: R, lcsc: lcscR(d.rPull), at: [-4, -6], board: [-13.2, -1.8, 90] }
    )
    vload.push('R3.1'); gnd.push('T.E'); gate.push('R3.2')
    nets.push({ name: 'SW_IN', kind: 'port', pins: ['R2.1', 'R1.1'], descr: 'Steuersignal (High = ein)' }, { name: 'HS_B', kind: 'local', pins: ['R2.2', 'T.B'] })
    if (d.clamp) {
      parts.push(
        { key: 'R4', symbol: 'Device:R', value: ohm(d.rSer!), footprint: R12, lcsc: d.rSer === 2000 ? 'C17944' : 'C17936', at: [-8, 4], board: [-9.2, -4, 0] },
        { key: 'DZ', symbol: 'Device:D_Zener', value: 'BZT52C10', footprint: 'Diode_SMD:D_SOD-123', lcsc: 'C19077408', at: [2, -7], rot: 90, board: [-17.2, 0, 90] }
      )
      vload.push('DZ.K'); gate.push('DZ.A', 'R4.1')
      nets.push({ name: 'HS_C', kind: 'local', pins: ['R4.2', 'T.C'] })
      notes.push(`Die Z-Diode hält die Gate-Source-Spannung bei 10 V (erlaubt ±${PFET.vgsMax} V); ${ohm(d.rSer!)}Ω (1206, 0,25 W) begrenzen ihren Strom und setzen beim höchsten Eingang ${de(d.pSer ?? 0, 2)} W um.`)
    } else gate.push('T.C')
    notes.push(
      `NPN-Pegelwandler: High am Eingang zieht das Gate nach Masse (ein), der Pull-up ${ohm(d.rPull)}Ω schaltet aus. Der 10-kΩ-Widerstand am Eingang hält den Ausgang aus, solange der Mikrocontroller startet.`,
      `Nur zum Ein- und Ausschalten: Das Ausschalten läuft über den Pull-up und dauert im ungünstigen Fall rund ${de(d.tOff * 1e6, 0)} µs. Für PWM gehört ein Gate-Treiber dazu (Variante mit ${GATE_DRIVER.type}).`
    )
  }
  if (kind !== 'resistive') {
    const fd = flybackDiode(amps)
    parts.push({ key: 'D', symbol: fd.symbol, value: fd.type, footprint: 'Diode_SMD:D_SMA', lcsc: fd.lcsc, at: [8, 6], rot: 90, board: [0.6, -5.8, 0] })
    gnd.push('D.A'); out.push('D.K')
    notes.push(`Freilaufdiode ${fd.type} (${fd.amps} A, ${fd.vrrm} V) von Masse zum Ausgang: fängt die Abschaltspitze von Spulen ab.`)
  } else notes.push('Ohne Freilaufdiode: nur für ohmsche Lasten (LED-Streifen, Lampen, Heizung). Kommt später eine Spule an den Ausgang, gehört eine Diode direkt an die Last.')
  nets.push(
    { name: 'V_LOAD', kind: 'port', pins: vload, descr: `Plus vom Eingang (bis ${de(d.kind === 'driver' ? HIGHSIDE_PWM_VMAX : HIGHSIDE_VMAX, 0)} V)` },
    ...(vdrv.length ? [{ name: 'V_DRV', kind: 'port' as const, pins: vdrv, descr: 'Versorgung des Gate-Treibers: dieselbe Spannung wie V_LOAD, hinter dem Verpolschutz abgegriffen' }] : []),
    { name: 'HS_GATE', kind: 'local', pins: gate },
    { name: 'LOAD_P', kind: 'port', pins: out, descr: 'geschaltetes Plus zur Last' },
    { name: 'GND', kind: 'power', pins: gnd }
  )
  notes.push(
    `${PFET.type}: RDS(on) höchstens ${de(d.rds * 1000, 1)} mΩ bei ${de(d.vgsMin)} V am Gate; die Kühlfahne (Drain) ist der Ausgang – als Kupferfläche ausführen, sie führt die Wärme ab (Rechnung für rund ${de(COOL_CM2)} cm² Kupfer, ${pfetRth()} K/W angenommen; Datenblatt: ${PFET.rthJA} K/W auf 6,5 cm²).`,
    'Leiterbahnen für V_LOAD und LOAD_P nach Strom auslegen; Source und Drain kurz und breit an die Klemmen.'
  )
  return {
    id: 'highside', title: `High-Side-Schalter ${d.kind === 'driver' ? 'mit Gate-Treiber (P-MOSFET, PWM)' : '(P-MOSFET, ein/aus)'}`,
    descr: `Schaltet den Plus einer Last, die mit Minus an der gemeinsamen Masse hängt: ${PFET.type} (TO-252) ${d.kind === 'driver' ? `mit Gate-Treiber ${GATE_DRIVER.type}` : 'mit NPN-Pegelwandler'}; High am Steuereingang = ein.`,
    parts, nets, ...(d.kind === 'driver' ? { nc: ['U.NC'] } : {}), notes
  }
}

/** Schraubklemmen Phoenix MKDS, Raster 5,08 mm: Nennstrom laut Hersteller (MKDS 1,5: 13,5 A; MKDS 3: 24 A). */
export const TERMINALS = [
  { series: 'MKDS-1,5', name: 'MKDS 1,5', amps: 13.5, wire: '1,5 mm²' },
  { series: 'MKDS-3', name: 'MKDS 3', amps: 24, wire: '2,5 mm²' }
] as const
/** Kleinste Klemme, deren Nennstrom reicht – sonst die größte (der Aufrufer meldet die Überschreitung). */
export function terminalFor(amps: number): typeof TERMINALS[number] {
  return TERMINALS.find(t => t.amps >= amps) ?? TERMINALS[TERMINALS.length - 1]
}
