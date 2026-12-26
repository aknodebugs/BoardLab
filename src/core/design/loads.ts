// Lastausgänge: Low-Side (N-MOSFET schaltet Minus) und High-Side (P-MOSFET schaltet Plus, Lasten an gemeinsamer Masse).
// Hier stehen die Bauteildaten mit Quelle, die Auslegung (Gate-Spannung, Einschaltwiderstand, Verlustleistung, Erwärmung,
// Schaltzeiten, höchste sinnvolle PWM-Frequenz) und die Bausteine dazu. plan.ts und requirements.ts rechnen mit denselben
// Funktionen, damit Text, Prüfung und Schaltung zusammenpassen. Nichts ist geschätzt, was im Datenblatt steht; was
// angenommen ist, heißt hier ausdrücklich „Annahme" und steht so auch im Entscheidungstext.
// Bewusst ohne Import aus requirements.ts/plan.ts (die lesen von hier).
import { BLOCKS, type BlockNet, type BlockPart, type CircuitBlock } from '../schematic/blocks'
import { R0603, surgeVolts } from './extras'
import { T_AMBIENT, T_JUNCTION } from './bridge'

const R = 'Resistor_SMD:R_0603_1608Metric', R12 = 'Resistor_SMD:R_1206_3216Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric'
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const lcscR = (v: number) => R0603.find(([x]) => x === v)![1]
const ohm = (v: number) => v >= 1000 ? (v % 1000 ? `${v / 1000}`.replace('.', 'k') : `${v / 1000}k`) : `${v}`

/**
 * P-Kanal-MOSFET für High-Side und Verpolschutz bei großem Strom. Werte aus dem Datenblatt Vishay SUD50P04-08
 * (Dok. 65594, Rev. B): UDS −40 V, UGS ±20 V, RDS(on) höchstens 8,1 mΩ bei −10 V und 11,7 mΩ bei −4,5 V, Schwelle
 * −1,0 … −2,5 V, Gate-Ladung 106 nC typ. / 159 nC max. (bei −10 V), Gate-Drain-Ladung 27 nC typ., RthJA 50 K/W auf
 * 1 Zoll² Kupfer (FR-4), Sperrschicht bis 150 °C. LCSC C506582 (SUD50P04-08-GE3), 1014 Stück am 25.12.2026.
 */
export interface PFet { type: string; symbol: string; footprint: string; lcsc: string; vds: number; vgsMax: number; rds10: number; rds45: number; vthMin: number; vthMax: number; qg: number; qgMax: number; qgd: number; rthJA: number; tjMax: number; source: string }
export const PFET: PFet = {
  type: 'SUD50P04-08', symbol: 'Transistor_FET:SUD50P04-08', footprint: 'Package_TO_SOT_SMD:TO-252-2', lcsc: 'C506582',
  vds: 40, vgsMax: 20, rds10: 0.0081, rds45: 0.0117, vthMin: 1.0, vthMax: 2.5, qg: 106e-9, qgMax: 159e-9, qgd: 27e-9, rthJA: 50, tjMax: 150,
  source: 'Datenblatt Vishay SUD50P04-08 (Dok. 65594, Rev. B)'
}
/** Dasselbe mit 60 V für Eingänge, deren Stoßspannung hinter der TVS über 40 V liegt (24 V: 45,4 V). Vishay SQD50P06-15L (Dok. 69098,
 *  Rev. E): 15,5 mΩ bei −10 V, 20 mΩ bei −4,5 V, UGS ±20 V. LCSC C3281500 (SQD50P06-15L_GE3), 3503 Stück am 25.12.2026. */
export const PFET60: PFet = {
  type: 'SQD50P06-15L', symbol: 'Transistor_FET:Q_PMOS_GDS', footprint: 'Package_TO_SOT_SMD:TO-252-2', lcsc: 'C3281500',
  vds: 60, vgsMax: 20, rds10: 0.0155, rds45: 0.02, vthMin: 1.5, vthMax: 2.5, qg: 98e-9, qgMax: 150e-9, qgd: 21e-9, rthJA: 50, tjMax: 175,
  source: 'Datenblatt Vishay SQD50P06-15L (Dok. 69098, Rev. E)'
}
/** Schalter, der den Stoß hinter der TVS aushält */
export const pfetFor = (vMax: number): PFet => surgeVolts(vMax) <= PFET.vds ? PFET : PFET60
/** Annahme: RDS(on) bei heißer Sperrschicht rund 1,5-fach (Kennlinie „On-Resistance vs. Junction Temperature" des Datenblatts, normiert). */
export const RDS_HOT = 1.5
/** Gate-Drain-Ladung: Das Datenblatt nennt nur den typischen Wert – Zuschlag wie bei der Gesamtladung (159/106). */
const qgdOf = (f: PFet) => f.qgd * f.qgMax / f.qg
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
 * passt zu 3,3-V-Pins), Spitzenstrom 1,5 A, Ausgangswiderstand höchstens 7,5 Ω (hier mit 8 Ω gerechnet), Grenzwert der Versorgung 20 V.
 * Quelle: Datenblatt Microchip MCP1415/16 (DS20002092G, Tabelle 1-1), Pinfolge NC, VDD, IN, GND, OUT. Nicht die Variante MCP1415R
 * bestellen – sie hat eine andere Pinfolge. LCSC C83776 (MCP1415T-E/OT), 6281 Stück am 25.12.2026.
 */
export const GATE_DRIVER = { type: 'MCP1415', symbol: 'Driver_FET:MCP1415', footprint: 'Package_TO_SOT_SMD:SOT-23-5', lcsc: 'C83776', vddMin: 4.5, vddMax: 18, vih: 2.4, rOut: 8, source: 'Datenblatt Microchip MCP1415/16 (DS20002092)' } as const
/** Z-Diode 18 V (16,8–19,1 V): begrenzt beim Stoß die Versorgung des Gate-Treibers (Grenzwert 20 V) und die Gate-Source-Spannung (±20 V) */
const Z18 = { symbol: 'Device:D_Zener', value: 'BZT52C18', footprint: 'Diode_SMD:D_SOD-123', lcsc: 'C43490' } as const
/** Gate-Widerstand zwischen Treiber und MOSFET (Ω). */
const RG = 22
/** PWM-Frequenz, für die die Schaltverluste im Text gerechnet werden (Hz) – Vorgabe vieler Controller (ESP8266: 1 kHz). */
export const F_PWM = 1000

/** Größter Eingang, an dem der High-Side-Schalter arbeiten darf: UDS mit Reserve. */
export const HIGHSIDE_VMAX = PFET60.vds * V_DERATE
/** Größter Eingang für PWM am High-Side-Schalter: Versorgung des Gate-Treibers (18 V) und UGS (±20 V), beides mit Reserve. */
export const HIGHSIDE_PWM_VMAX = Math.min(PFET.vgsMax * V_DERATE, 16)
/** Kleinster Eingang: Darunter erreicht das Gate keine 4,5 V (kleinste Spannung, für die das Datenblatt RDS(on) nennt). */
export const HIGHSIDE_VMIN = 5

/** Höchstwert von RDS(on) bei der Gate-Spannung vgs (V, Betrag): zwischen den beiden Datenblattwerten linear – auf der sicheren Seite. */
export function pfetRds(vgs: number, f: PFet = PFET): number | undefined {
  if (vgs >= 10) return f.rds10
  if (vgs < 4.5) return undefined
  return f.rds45 - (f.rds45 - f.rds10) * (vgs - 4.5) / 5.5
}

export interface HighSideDesign {
  fet: PFet
  /** höchste Spannung hinter der TVS (V) – danach sind MOSFET und Freilaufdiode gewählt */
  surge: number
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
  const PF = pfetFor(vMax), surge = surgeVolts(vMax), qgd = qgdOf(PF)
  let clamp = false, rPull = 10000, rSer: number | undefined, vgsMin: number, vgsMax: number, tOn: number, tOff: number
  if (vMax > PF.vds * V_DERATE) problems.push(`Eingang bis ${de(vMax)} V: Der ${PF.type} sperrt ${PF.vds} V; mit 20 % Reserve sind höchstens ${de(PF.vds * V_DERATE)} V zulässig.`)
  if (kind === 'driver') {
    // Treiber an der Lastspannung: Gate schwingt zwischen 0 V (ein) und Eingang (aus)
    vgsMin = vMin; vgsMax = vMax
    if (vMax > HIGHSIDE_PWM_VMAX) problems.push(`PWM am High-Side-Schalter geht nur bis ${de(HIGHSIDE_PWM_VMAX)} V Eingang: Der Gate-Treiber ${GATE_DRIVER.type} verträgt höchstens ${GATE_DRIVER.vddMax} V, das Gate des ${PF.type} ±${PF.vgsMax} V. Bei ${de(vMax)} V entweder ohne PWM schalten (nur ein/aus) oder Minus schalten (Low-Side).`)
    if (vMin < Math.max(GATE_DRIVER.vddMin, HIGHSIDE_VMIN)) problems.push(`Eingang ab ${de(vMin)} V: Der Gate-Treiber ${GATE_DRIVER.type} braucht mindestens ${de(Math.max(GATE_DRIVER.vddMin, HIGHSIDE_VMIN))} V.`)
    // Einschalten: Treiber zieht das Gate über RG nach Masse; Ausschalten: er drückt es über RG an den Eingang
    tOn = qgd / (Math.max(vMin - (PF.vthMax + 0.3), 0.5) / (RG + GATE_DRIVER.rOut))
    tOff = qgd / (PF.vthMin / (RG + GATE_DRIVER.rOut))
  } else {
    // NPN zieht das Gate nach Masse (UCE rund 0,2 V); über 16 V begrenzt eine Z-Diode 10 V, davor ein Widerstand (1206)
    clamp = vMax > PF.vgsMax * V_DERATE
    if (clamp) {
      rPull = 1800
      rSer = [2000, 4700].find(r => (vMax - 10.2) ** 2 / r <= 0.15) ?? 4700
      const div = (v: number) => Math.min(10, (v - 0.2) * rPull / (rPull + rSer!))
      vgsMin = div(vMin); vgsMax = div(vMax)
    } else {
      // Pull-up so, dass er im eingeschalteten Zustand höchstens 60 mW umsetzt (0603: 100 mW)
      rPull = pick0603(Math.max(1000, vMax * vMax / 0.06))
      vgsMin = vMin - 0.2; vgsMax = vMax - 0.2
      // Beim Stoß käme sonst die ganze Klemmspannung ans Gate (erlaubt ±20 V): Z-Diode 18 V, davor 470 Ω
      if (surge > PF.vgsMax) { rSer = 470; vgsMin *= rPull / (rPull + rSer); vgsMax *= rPull / (rPull + rSer) }
    }
    // Einschalten über den Transistor (mit Z-Diode über rSer), Ausschalten nur über den Pull-up
    tOn = qgd / (rSer ? Math.max(vMin - 0.2 - (PF.vthMax + 0.3), 0.5) / rSer : 0.05)
    tOff = qgd / (PF.vthMin / rPull)
  }
  const rds = pfetRds(vgsMin, PF)
  if (rds === undefined) problems.push(`Am Gate liegen nur ${de(vgsMin)} V an; das Datenblatt des ${PF.type} nennt RDS(on) erst ab 4,5 V – für diesen Eingang ist der Schalter nicht ausgelegt.`)
  const pCond = amps * amps * (rds ?? PF.rds45) * RDS_HOT
  const eSw = 0.5 * vMax * amps * (tOn + tOff)
  const pSw = pwm ? eSw * F_PWM : 0
  const rth = pfetRth(), pTot = pCond + pSw, dT = pTot * rth
  // höchste sinnvolle Frequenz: Schaltverluste höchstens so groß wie die Leitverluste, Flanken höchstens 1 % der Periode,
  // und die Erwärmung bleibt unter DT_MAX
  const fMax = kind !== 'driver' || !(eSw > 0) ? 0 : floor1(Math.min(pCond / eSw, 0.01 / (tOn + tOff), Math.max(0, DT_MAX / rth - pCond) / eSw))
  if (dT > DT_MAX) problems.push(`${de(amps)} A je Ausgang: ${de(pTot, 2)} W Verlust erwärmen den ${PF.type} um rund ${de(dT, 0)} K (zugelassen ${DT_MAX} K; gerechnet mit ${rth} K/W für rund ${de(COOL_CM2)} cm² Kupfer an der Kühlfahne).`)
  return { fet: PF, surge, kind, clamp, rPull, ...(rSer ? { rSer, pSer: clamp ? (vMax - 10.2) ** 2 / rSer : 0 } : {}), vgsMin, vgsMax, rds: rds ?? PF.rds45, pCond, tOn, tOff, eSw, pSw, pTot, dT, fMax, problems }
}

/** Größter Strom je High-Side-Ausgang (A, in Schritten von 0,5 A), bei dem die Erwärmung unter DT_MAX bleibt; 0 = bei diesem Eingang gar nicht. */
export function highSideMaxAmps(vMin: number, vMax: number, pwm: boolean): number {
  let best = 0
  for (let a = 0.5; a <= 20; a += 0.5) { if (highSideDesign(vMin, vMax, a, pwm).problems.length) break; best = a }
  return best
}

/** Freilaufdiode nach Laststrom: Schottky im SMA-Gehäuse, 40 V oder – wenn der Stoß am Eingang (surge) darüber liegt – 60 V. */
export interface FlyDiode { type: string; symbol: string; lcsc: string; amps: number; vrrm: number; footprint: string }
export function flybackDiode(amps: number, surge = 0, pwm = false): FlyDiode {
  // Getaktet leitet sie in jeder Pause. Gerechnet mit halbem Tastgrad: Im SMA (Uf 0,55 V, 88 K/W, Richtwerte) sind das ab 2,5 A mehr als 60 K
  // Erwärmung – dann das größere SMC-Gehäuse (B560C, 60 V, 5 A)
  if (pwm && 0.55 * amps / 2 * 88 > 60) return { type: 'B560C', symbol: 'Device:D_Schottky', lcsc: 'C85100', amps: 5, vrrm: 60, footprint: 'Diode_SMD:D_SMC' }
  return { ...smaDiode(amps, surge), footprint: 'Diode_SMD:D_SMA' }
}
function smaDiode(amps: number, surge: number): Omit<FlyDiode, 'footprint'> {
  if (surge > 40) return amps <= 1 ? { type: 'SS16', symbol: 'Diode:SS16', lcsc: 'C2481', amps: 1, vrrm: 60 } : amps <= 3 ? { type: 'SS36', symbol: 'Diode:SS36', lcsc: 'C16015', amps: 3, vrrm: 60 } : { type: 'SS56', symbol: 'Device:D_Schottky', lcsc: 'C65009', amps: 5, vrrm: 60 }
  if (amps <= 1) return { type: 'SS14', symbol: 'Diode:SS14', lcsc: 'C2480', amps: 1, vrrm: 40 }
  if (amps <= 3) return { type: 'SS34', symbol: 'Diode:SS34', lcsc: 'C8678', amps: 3, vrrm: 40 }
  // über 3 A immer der 60-V-Typ: eine Nummer für beide Fälle, seine Pads passen auf den SMA-Footprint
  return { type: 'SS56', symbol: 'Device:D_Schottky', lcsc: 'C65009', amps: 5, vrrm: 60 }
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
 * Schalter für Minus (Low-Side). Kleine Ströme schaltet ein SOT-23 direkt vom 3,3-V-Pin; darüber ein MOSFET im DPAK mit Gate-Treiber.
 * AO3400A (AOS Rev. 3.1): 30 V, höchstens 48 mΩ bei 2,5 V am Gate. 
 * SSM3K2615R (Toshiba Rev. 2.0, 30.01.2015): 60 V, höchstens 580 mΩ bei 3,3 V am Gate, UGS ±20 V, 1 W auf 645 mm² Kupfer (125 K/W); bis 0,5 A sind das
 * warm rund 0,23 W. SOT-23F mit der Pinfolge G, S, D passt auf die Pads des SOT-23. LCSC C22371361 (LXGF), 2234 Stück am 25.12.2026. Hinter der TVS für
 * 24 V stehen beim Stoß 45,4 V: 60 V lassen 20 % Reserve, die 55 V des früheren AO3422 nicht.
 * IRLR3636 (Infineon PD-96224): 60 V, 8,3 mΩ bei 4,5 V und 6,8 mΩ bei 10 V, UGS ±16 V, RthJA 50 K/W auf 1 Zoll², LCSC C67279 (3204 Stück am 25.12.2026).
 */
/**
 * Dauerstrom (A, auf 0,5 A abgerundet), bei dem die Sperrschicht bei 40 °C Umgebung höchstens 130 °C erreicht (20 K Reserve). Eingerechnet sind 25 K für die
 * Wärme der Nachbarn auf einer kleinen Platine und 36 % Unsicherheit der Erwärmung (beides Richtwerte aus der Wärmerechnung gebauter Entwürfe).
 */
const fetAmps = (rds: number, rth: number): number => Math.floor(Math.sqrt((T_JUNCTION - T_AMBIENT - 25) / 1.36 / (rds * RDS_HOT * rth)) * 2) / 2
export const NFETS = {
  small: { type: 'AO3400A', symbol: 'Transistor_FET:AO3400A', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C20917', vds: 30, rds: 0.048, ug: 2.5, amps: fetAmps(0.048, 125), n: 1 },
  small60: { type: 'SSM3K2615R', symbol: 'Transistor_FET:Q_NMOS_GSD', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C22371361', vds: 60, rds: 0.58, ug: 3.3, amps: fetAmps(0.58, 125), n: 1 },
  /** zwei AO3400A parallel: für eine Li-Ion-Zelle, aus der ein Gate-Treiber (ab 4,5 V) nicht läuft */
  pair: { type: 'AO3400A', symbol: 'Transistor_FET:AO3400A', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C20917', vds: 30, rds: 0.024, ug: 2.5, amps: 2 * fetAmps(0.048, 125), n: 2 },
  big: { type: 'IRLR3636', symbol: 'Transistor_FET:Q_NMOS_GDS', footprint: 'Package_TO_SOT_SMD:TO-252-2', lcsc: 'C67279', vds: 60, rds: 0.0083, ug: 4.5, amps: 6.5, n: 1 }
} as const
/** Gate-Treiber für den großen Low-Side-Schalter: MCP1416 (nicht invertierend, sonst wie MCP1415), LCSC C83775 (MCP1416T-E/OT), 6872 Stück am 25.12.2026 */
export const LOW_DRIVER = { type: 'MCP1416', symbol: 'Driver_FET:MCP1416', footprint: 'Package_TO_SOT_SMD:SOT-23-5', lcsc: 'C83775' } as const
export type LowFet = typeof NFETS[keyof typeof NFETS]
/** Schalter für amps (A) an vMin bis vMax (V): der kleinste, der Strom und Stoßspannung trägt; der größte, wenn keiner reicht. Unter 4,5 V läuft der Gate-Treiber nicht. */
export const lowsideFet = (vMax: number, amps: number, vMin = vMax): LowFet => { const l = vMin < GATE_DRIVER.vddMin ? [NFETS.small, NFETS.pair] : [NFETS.small, NFETS.small60, NFETS.big]; return l.find(f => f.vds >= surgeVolts(vMax) && f.amps >= amps - 1e-9) ?? l[l.length - 1] }
/** Größter Strom (A) eines Minus schaltenden Ausgangs bei dieser kleinsten Lastspannung */
export const lowsideMax = (vMin: number): number => vMin < GATE_DRIVER.vddMin ? NFETS.pair.amps : NFETS.big.amps

/**
 * Low-Side-Schalter mit Freilaufdiode nur bei induktiver oder unbekannter Last, beide nach Strom und Stoßspannung gewählt.
 * vMax: höchste Lastspannung (V).
 */
export function lowsideBlock(amps: number, kind: LoadKind, vMax = 12, pwm = false, vMin = vMax): CircuitBlock {
  const b = BLOCKS.find(x => x.id === 'lowside')!, f = lowsideFet(vMax, amps, vMin), diode = kind === 'resistive' ? undefined : flybackDiode(amps, surgeVolts(vMax), pwm)
  const dNote = diode ? [`Freilaufdiode ${diode.type} (${diode.amps} A, ${diode.vrrm} V) dicht an die Klemme der Last – sie fängt die Abschaltspitze von Spulen ab.`] : ['Ohne Freilaufdiode: nur für ohmsche Lasten. Kommt später eine Spule (Relais, Ventil, Motor) an den Ausgang, gehört eine Diode direkt an die Last.']
  const dPart = (at: [number, number, number]): BlockPart[] => diode ? [{ key: 'D', symbol: diode.symbol, value: diode.type, footprint: diode.footprint, lcsc: diode.lcsc, at: [4, -6], rot: 90, board: at }] : []
  const load: BlockNet[] = [
    { name: 'LOAD_N', kind: 'port', pins: ['Q.D', ...(diode ? ['D.A'] : [])], descr: 'Minus der Last' },
    ...(diode || f === NFETS.big ? [{ name: 'V_LOAD', kind: 'port' as const, pins: [...(diode ? ['D.K'] : []), ...(f === NFETS.big ? ['R3.1'] : [])], descr: 'Plus der Last' }] : [])
  ]
  if (f !== NFETS.big) return {
    ...b, title: `Lastschalter ${diode ? `mit Freilaufdiode ${diode.type}` : 'ohne Freilaufdiode'} (${f.n > 1 ? '2 × ' : ''}N-MOSFET ${f.type})`,
    descr: diode ? b.descr : 'Schaltet eine ohmsche Last (LED-Streifen, Lampe, Heizung) gegen Masse; Ansteuerung direkt vom 3,3-V-Pin.',
    parts: [...b.parts.filter(p => p.key !== 'D').map(p => p.key === 'Q' ? { ...p, symbol: f.symbol, value: f.type, lcsc: f.lcsc } : p), ...(f.n > 1 ? [{ key: 'Q2', symbol: f.symbol, value: f.type, footprint: f.footprint, lcsc: f.lcsc, at: [14, 0] as [number, number], board: [0, 3.6, 0] as [number, number, number] }] : []), ...dPart([0, diode?.type === 'B560C' ? -6.2 : -4.5, 0])],
    nets: [...b.nets.filter(n => !/^(LOAD_N|V_LOAD)$/.test(n.name)), ...load].map(n => f.n > 1 ? { ...n, pins: n.pins.flatMap(p => /^Q\./.test(p) ? [p, p.replace('Q.', 'Q2.')] : [p]) } : n),
    notes: [...dNote, 'Der 4,7-kΩ-Widerstand hält den MOSFET aus, solange der Mikrocontroller startet.', `${f.type}: ${f.vds} V, höchstens ${de(f.rds * 1000, 0)} mΩ bei ${de(f.ug)} V am Gate, im SOT-23 ${f.n > 1 ? 'zu zweit ' : ''}dauernd bis ${de(f.amps)} A (gerechnet: höchstens 130 °C bei 40 °C Umgebung); Leiterbahnen für LOAD_N und V_LOAD nach Strom auslegen.`]
  }
  // Versorgung des Treibers: Z-Diode 12 V hinter einem Vorwiderstand, damit weder Treiber (18 V) noch Gate (±16 V) die Lastspannung sehen
  const low = vMax <= 13.2
  return {
    id: 'lowside', title: `Lastschalter bis ${de(f.amps)} A mit Gate-Treiber (N-MOSFET ${f.type})`,
    descr: `Schaltet eine Last bis ${de(f.amps)} A gegen Masse: ${f.type} im DPAK mit Gate-Treiber ${LOW_DRIVER.type}, PWM-fähig; High am Steuereingang = ein.`,
    parts: [
      { key: 'Q', symbol: f.symbol, value: f.type, footprint: f.footprint, lcsc: f.lcsc, at: [0, 0], board: [0, 0, 0] },
      { key: 'U', symbol: LOW_DRIVER.symbol, value: LOW_DRIVER.type, footprint: LOW_DRIVER.footprint, lcsc: LOW_DRIVER.lcsc, at: [-14, 0], board: [-9.6, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: '4k7', footprint: R, lcsc: 'C23162', at: [-24, 6], board: [-15, 1.8, 90] },
      { key: 'R2', symbol: 'Device:R', value: String(RG), footprint: R, lcsc: 'C23345', at: [-6, -1], rot: 90, board: [-13.2, -1.8, 90] },
      { key: 'R3', symbol: 'Device:R', value: low ? '220' : '2k2', footprint: low ? R : R12, lcsc: low ? 'C22962' : 'C17948', at: [-10, -7], board: [-9.2, -4, 0] },
      { key: 'C', symbol: 'Device:C', value: '1µF/50V', footprint: C6, lcsc: 'C15849', at: [-18, -7], board: [-13.2, 1.8, 90] },
      { key: 'DZ', symbol: 'Device:D_Zener', value: 'BZT52C12', footprint: 'Diode_SMD:D_SOD-123', lcsc: 'C173429', at: [-22, -7], rot: 90, board: [-17.2, 0, 90] },
      ...dPart([0.6, diode?.type === 'B560C' ? -7.4 : -5.8, 0])
    ],
    nets: [
      { name: 'SW_IN', kind: 'port', pins: ['U.IN', 'R1.1'], descr: 'Steuersignal (High = ein), PWM' },
      { name: 'LS_DRV', kind: 'local', pins: ['U.OUT', 'R2.1'] },
      { name: 'LS_GATE', kind: 'local', pins: ['R2.2', 'Q.G'] },
      { name: 'LS_VDD', kind: 'local', pins: ['U.Vdd', 'C.1', 'R3.2', 'DZ.K'] },
      { name: 'GND', kind: 'power', pins: ['Q.S', 'U.GND', 'R1.2', 'C.2', 'DZ.A'] },
      ...load
    ],
    nc: ['U.NC'],
    notes: [
      ...dNote,
      `Der Treiber läuft hinter ${low ? '220 Ω' : '2,2 kΩ'} an einer Z-Diode 12 V: So sehen weder ${LOW_DRIVER.type} (höchstens 18 V) noch das Gate (±16 V) die Lastspannung samt Spitzen. 4,7 kΩ am Eingang halten den Ausgang beim Start aus.`,
      `${f.type}: höchstens ${de(f.rds * 1000)} mΩ bei 4,5 V am Gate; ${de(f.amps)} A erwärmen ihn mit rund ${de(COOL_CM2)} cm² Kupfer an der Kühlfahne um rund ${DT_MAX} K (${pfetRth()} K/W, Annahme).`,
      `${LOW_DRIVER.type}T-E/OT bestellen – die Variante ${LOW_DRIVER.type}R hat eine andere Pinfolge. Ohne Lastspannung ist der Ausgang aus.`
    ]
  }
}

/**
 * Pufferkondensatoren für getaktete Lasten: Aluminium-Elkos SMD (RVT-Reihe, 105 °C), je Nennspannung. Der Stoß hinter der TVS darf das
 * 1,15-Fache der Nennspannung nicht überschreiten (IEC 60384-4). LCSC-Nummern am 25.12.2026 am Lager.
 */
export const LOAD_CAPS = [
  { value: '470µF/25V', uf: 470, volts: 25, footprint: 'Capacitor_SMD:CP_Elec_10x10.5', size: '10 × 10,2 mm', lcsc: 'C2895277' },
  { value: '220µF/35V', uf: 220, volts: 35, footprint: 'Capacitor_SMD:CP_Elec_8x10.5', size: '8 × 10,2 mm', lcsc: 'C2836441' },
  { value: '100µF/50V', uf: 100, volts: 50, footprint: 'Capacitor_SMD:CP_Elec_8x10.5', size: '8 × 10,2 mm', lcsc: 'C2836439' }
] as const
export const loadCapFor = (vMax: number) => LOAD_CAPS.find(c => c.volts >= vMax * 1.25 && c.volts * 1.15 >= surgeVolts(vMax))
/** Pufferkondensator an der Lastversorgung (V_LOAD gegen Masse), dicht an den Schaltern. Pluspol = Pad 1. */
export function loadCapBlock(c: typeof LOAD_CAPS[number]): CircuitBlock {
  return {
    id: 'loadcap', title: `Pufferkondensator ${c.value} der Lastversorgung`,
    descr: 'Elko an der Lastversorgung: liefert die Stromsprünge beim Takten (PWM), damit sie nicht über die ganze Zuleitung fließen.',
    parts: [{ key: 'C', symbol: 'Device:C', value: c.value, footprint: c.footprint, lcsc: c.lcsc, at: [0, 0], board: [0, 0, 0] }],
    nets: [{ name: 'V_LOAD', kind: 'port', pins: ['C.1'], descr: 'Plus der Lastversorgung (Pluspol des Elkos)' }, { name: 'GND', kind: 'power', pins: ['C.2'] }],
    notes: [`Elko ${c.value}, ${c.size}: Pluspol an Pad 1 (im Bestückungsdruck markiert). Richtwert – bei langer Zuleitung größer wählen.`]
  }
}

/**
 * High-Side-Schalter: P-MOSFET SUD50P04-08 (TO-252) in der Plusleitung, Source am Eingang, Drain zur Last. Lasten hängen
 * mit Minus an der gemeinsamen Masse. Ein = High am Steuereingang; ein 4,7-kΩ-Widerstand hält den Eingang beim Start auf Low.
 * driver: Gate-Treiber MCP1415 (invertierend) an der Lastspannung, 22 Ω zum Gate – für PWM. 220 Ω und
 * eine Z-Diode 18 V schützen seine Versorgung vor Spitzen.
 * discrete: NPN MMBT3904 zieht das Gate nach Masse, ein Pull-up schaltet aus – nur für Ein/Aus; über 16 V mit Z-Diode 10 V.
 * Die Freilaufdiode (Masse → Ausgang) kommt nur bei induktiver oder unbekannter Last dazu.
 */
export function highsideBlock(d: HighSideDesign, amps: number, kind: LoadKind): CircuitBlock {
  const PF = d.fet, soft = !d.clamp && d.surge > PF.vgsMax
  const parts: BlockPart[] = [
    { key: 'Q', symbol: PF.symbol, value: PF.type, footprint: PF.footprint, lcsc: PF.lcsc, at: [0, 0], board: [0, 0, 0] },
    { key: 'R1', symbol: 'Device:R', value: '4k7', footprint: R, lcsc: 'C23162', at: [-24, 6], board: [-15, 1.8, 90] }
  ]
  const nets: BlockNet[] = []
  const vload = ['Q.S'], gnd = ['R1.2'], gate = ['Q.G'], out = ['Q.D']
  const notes: string[] = []
  if (d.kind === 'driver') {
    parts.push(
      { key: 'U', symbol: GATE_DRIVER.symbol, value: GATE_DRIVER.type, footprint: GATE_DRIVER.footprint, lcsc: GATE_DRIVER.lcsc, at: [-14, 0], board: [-9.6, 0, 0] },
      { key: 'R2', symbol: 'Device:R', value: String(RG), footprint: R, lcsc: 'C23345', at: [-6, -1], rot: 90, board: [-13.2, -1.8, 90] },
      { key: 'R3', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-4, -6], board: [-15, -1.8, 90] },
      { key: 'C', symbol: 'Device:C', value: '1µF/50V', footprint: C6, lcsc: 'C15849', at: [-10, -7], board: [-13.2, 1.8, 90] },
      { key: 'R4', symbol: 'Device:R', value: '220', footprint: R, lcsc: 'C22962', at: [-18, -7], board: [-9.6, 3.4, 0] },
      { key: 'DV', ...Z18, at: [-22, -7], rot: 90, board: [-17.2, 0, 90] }
    )
    vload.push('R3.1', 'R4.1'); gnd.push('DV.A'); gnd.push('U.GND', 'C.2'); gate.push('R2.2', 'R3.2')
    nets.push(
      { name: 'SW_IN', kind: 'port', pins: ['U.IN', 'R1.1'], descr: 'Steuersignal (High = ein), PWM' },
      { name: 'HS_DRV', kind: 'local', pins: ['U.~{OUT}', 'R2.1'] },
      { name: 'HS_VDD', kind: 'local', pins: ['U.Vdd', 'C.1', 'R4.2', 'DV.K'] }
    )
    notes.push(
      `Gate-Treiber ${GATE_DRIVER.type} (invertierend) an der Lastspannung: High am Eingang zieht das Gate nach Masse (ein), Low legt es an Plus (aus). Der 4,7-kΩ-Widerstand am Eingang hält den Ausgang aus, solange der Mikrocontroller startet.`,
      `Schaltzeiten im ungünstigen Fall: ein ${de(d.tOn * 1e6, 1)} µs, aus ${de(d.tOff * 1e6, 1)} µs (Gate-Drain-Ladung ${de(qgdOf(PF) * 1e9, 0)} nC über ${RG} Ω). Sinnvoll bis rund ${de(d.fMax, 0)} Hz PWM.`,
      `${GATE_DRIVER.type}T-E/OT bestellen (SOT-23-5) – die Variante ${GATE_DRIVER.type}R hat eine andere Pinfolge. 1 µF dicht an VDD/GND des Treibers. 220 Ω und die Z-Diode 18 V halten Spannungsspitzen vom Treiber fern (Grenzwert 20 V).`
    )
  } else {
    parts.push(
      // ausgeschaltet liegt am Kollektor die volle Stoßspannung: über 32 V (80 % von 40 V) der MMBT5551 mit 160 V, gleiche Pinfolge B, E, C (JSCJ MMBT5551, gelesen 25.12.2026)
      { key: 'T', ...(d.surge > 32 ? { symbol: 'Transistor_BJT:MMBT5551L', value: 'MMBT5551', lcsc: 'C2145' } : { symbol: 'Transistor_BJT:MMBT3904', value: 'MMBT3904', lcsc: 'C20526' }), footprint: 'Package_TO_SOT_SMD:SOT-23', at: [-14, 2], board: [-9.6, 0, 0] },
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
      notes.push(`Die Z-Diode hält die Gate-Source-Spannung bei 10 V (erlaubt ±${PF.vgsMax} V); ${ohm(d.rSer!)}Ω (1206, 0,25 W) begrenzen ihren Strom und setzen beim höchsten Eingang ${de(d.pSer ?? 0, 2)} W um.`)
    } else if (soft) {
      parts.push({ key: 'R4', symbol: 'Device:R', value: '470', footprint: R, lcsc: lcscR(470), at: [-8, 4], board: [-9.6, 3.4, 0] })
      gate.push('R4.1'); nets.push({ name: 'HS_C', kind: 'local', pins: ['R4.2', 'T.C'] })
    } else gate.push('T.C')
    notes.push(
      `NPN-Pegelwandler: High am Eingang zieht das Gate nach Masse (ein), der Pull-up ${ohm(d.rPull)}Ω schaltet aus. Der 4,7-kΩ-Widerstand am Eingang hält den Ausgang aus, solange der Mikrocontroller startet.`,
      `Nur zum Ein- und Ausschalten: Das Ausschalten läuft über den Pull-up und dauert im ungünstigen Fall rund ${de(d.tOff * 1e6, 0)} µs. Für PWM gehört ein Gate-Treiber dazu (Variante mit ${GATE_DRIVER.type}).`
    )
  }
  if (soft) {
    parts.push({ key: 'DZ', ...Z18, at: [2, -7], rot: 90, board: d.kind === 'driver' ? [-9.6, -3.6, 0] : [-17.2, 0, 90] })
    vload.push('DZ.K'); gate.push('DZ.A')
    notes.push(`Z-Diode 18 V zwischen Gate und Source: Beim Stoß klemmt die TVS erst bei ${de(d.surge)} V, das Gate verträgt ±${PF.vgsMax} V.`)
  }
  if (kind !== 'resistive') {
    const fd = flybackDiode(amps, d.surge, d.kind === 'driver'), wide = fd.type === 'B560C'
    parts.push({ key: 'D', symbol: fd.symbol, value: fd.type, footprint: fd.footprint, lcsc: fd.lcsc, at: [8, 6], rot: 90, board: [0.6, wide ? -7.4 : -5.8, 0] })
    gnd.push('D.A'); out.push('D.K')
    notes.push(`Freilaufdiode ${fd.type} (${fd.amps} A, ${fd.vrrm} V) von Masse zum Ausgang: fängt die Abschaltspitze von Spulen ab.`)
  } else notes.push('Ohne Freilaufdiode: nur für ohmsche Lasten (LED-Streifen, Lampen, Heizung). Kommt später eine Spule an den Ausgang, gehört eine Diode direkt an die Last.')
  nets.push(
    { name: 'V_LOAD', kind: 'port', pins: vload, descr: `Plus vom Eingang (bis ${de(d.kind === 'driver' ? HIGHSIDE_PWM_VMAX : HIGHSIDE_VMAX, 0)} V)` },
    { name: 'HS_GATE', kind: 'local', pins: gate },
    { name: 'LOAD_P', kind: 'port', pins: out, descr: 'geschaltetes Plus zur Last' },
    { name: 'GND', kind: 'power', pins: gnd }
  )
  notes.push(
    `${PF.type}: RDS(on) höchstens ${de(d.rds * 1000, 1)} mΩ bei ${de(d.vgsMin)} V am Gate; die Kühlfahne (Drain) ist der Ausgang – als Kupferfläche ausführen, sie führt die Wärme ab (Rechnung für rund ${de(COOL_CM2)} cm² Kupfer, ${pfetRth()} K/W angenommen; Datenblatt: ${PF.rthJA} K/W auf 6,5 cm²).`,
    'Leiterbahnen für V_LOAD und LOAD_P nach Strom auslegen; Source und Drain kurz und breit an die Klemmen.'
  )
  return {
    id: 'highside', title: `High-Side-Schalter ${d.kind === 'driver' ? 'mit Gate-Treiber (P-MOSFET, PWM)' : '(P-MOSFET, ein/aus)'}`,
    descr: `Schaltet den Plus einer Last, die mit Minus an der gemeinsamen Masse hängt: ${PF.type} (TO-252) ${d.kind === 'driver' ? `mit Gate-Treiber ${GATE_DRIVER.type}` : 'mit NPN-Pegelwandler'}; High am Steuereingang = ein.`,
    parts, nets, ...(d.kind === 'driver' ? { nc: ['U.NC'] } : {}), notes
  }
}

/** Schraubklemmen Phoenix MKDS, Raster 5,08 mm: Nennstrom laut Hersteller (MKDS 1,5: 13,5 A; MKDS 3: 24 A). */
export const TERMINALS = [
  { series: 'MKDS-1,5', name: 'MKDS 1,5', amps: 13.5, wire: '1,5 mm²' },
  { series: 'MKDS-3', name: 'MKDS 3', amps: 24, wire: '2,5 mm²' }
] as const
/** Kleinste Klemme, deren Nennstrom reicht – sonst die größte (der Aufrufer meldet die Überschreitung). */
/** Dauerstrom höchstens 80 % des Nennstroms je Pol (dieselbe Reserve wie die Prüfung „Strom je Kontakt") */
export const TERMINAL_SHARE = 0.8
export function terminalFor(amps: number): typeof TERMINALS[number] {
  return TERMINALS.find(t => t.amps * TERMINAL_SHARE >= amps) ?? TERMINALS[TERMINALS.length - 1]
}
