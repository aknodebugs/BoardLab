// Netznamen deuten: Masse, Schutzleiter, Netzspannung, Versorgungsschiene oder Signal. Namen aus hierarchischen
// Schaltplänen („/Netzteil/GND") zählen nach ihrem letzten Teil. Alles, was aus Namen schließt (Schaltplan, Simulation,
// Wärme, EMV, Regelprüfung, Anordnung), nutzt diese eine Stelle – gleicher Name, gleiche Einordnung.

/** Letzter Teil des Netznamens ohne Blattpfad, in Großbuchstaben */
export const netLeaf = (n: string) => (n.split('/').pop() ?? n).trim().toUpperCase()

const shownOf = new WeakMap<readonly string[], string[]>()
/** Anzeigename eines Netzes: ohne führenden Schrägstrich, solange das eindeutig ist. „/3V3" und „3V3" sind zwei getrennte Netze; gäbe es einen zweiten Namen, der gekürzt gleich
 *  aussähe oder nur in Groß-/Kleinschreibung oder Leerzeichen abweicht, steht bei allen der volle da. Ein Netz ohne Namen bekommt seine Nummer */
export function netShown(b: { nets: readonly string[] }, n: number): string {
  if (!(n > 0)) return ''
  let l = shownOf.get(b.nets)
  if (!l) {
    const short = b.nets.map(x => (x ?? '').replace(/^\//, '')), key = (x: string) => x.replace(/\s+/g, '').toUpperCase(), many = new Map<string, number>(), same = new Map<string, number>()
    short.forEach((x, i) => { if (i && x) { many.set(key(x), (many.get(key(x)) ?? 0) + 1); same.set(b.nets[i], (same.get(b.nets[i]) ?? 0) + 1) } })
    l = b.nets.map((x, i) => !i ? '' : !short[i] ? `Netz ${i}` : many.get(key(short[i])) === 1 ? short[i] : `${x.replace(/^\s+|\s+$|\s{2,}/g, s => '␣'.repeat(s.length))}${same.get(x)! > 1 ? ` (Netz ${i})` : ''}`)
    shownOf.set(b.nets, l)
  }
  return l[n] ?? `Netz ${n}`
}

/** Masse: GND, AGND, PGND_2, GNDA, GND@1, USB_GND, ISOGND, VSS, AVSS, 0V, MASSE … Mess- und Steuerwörter dahinter machen daraus ein
 *  Signal (GND_DET, GND_SENSE); 0V9 oder PERIPH_3V3 sind Schienen, VSS_NEG eine negative */
export const GND_RE = /^(?:.*\/)?(?!.*VSS\w*[-_ .](?:NEG|MINUS)|(?:NEG|MINUS)[-_ .].*VSS)(?!.*(?:GND|VSS|MASSE)(?:.*[-_ .@])?(?:V?SENSE|SNS|SENS|DET|DETECT|MON|MONITOR|MEAS|MESS|ADC|FB|EN|OK|FAULT|FLT)\d*(?:[-_ .@]|$))(?:(?:[A-Z0-9+]+[-_ .])*(?:[A-Z0-9]*GND[A-Z]*|[ADP]?VSS[A-Z]{0,3}|MASSE)\d*(?:[-_ .@][A-Z0-9]+)*|0V(?:[-_ .][A-Z0-9]+)*|(?:(?:SIGNAL|DIGITAL|ANALOG|POWER|CHASSIS)[-_ ])?GROUND|EARTH)$/i
export const isGround = (n: string) => GND_RE.test(n)

/** Zusätze, mit denen ein Leiter hinter Sicherung, Schalter oder Klemme weitergeführt wird (L_OUT, N_F, L1_SW …) */
const SUFFIX = /^(IN|OUT|F|FUSE|FUSED|SW|SWITCHED|LAST|LOAD|GESCHALTET|REL|RELAIS|EIN|AUS|EINGANG|AUSGANG|NACH|VOR|K?\d{1,2})$/
const WORD = /^(MAINS|NETZ|NETZSPANNUNG|VAC|(?:100|110|115|120|127|200|208|220|230|240|277|380|400|415|480)V?(?:AC)?)$/
const PHASE: Record<string, MainsRole> = { L: 'L', LINE: 'L', LIVE: 'L', HOT: 'L', PHASE: 'L', PH: 'L', ACL: 'L', L1: 'L1', L2: 'L2', L3: 'L3', ACL1: 'L1', ACL2: 'L2', ACL3: 'L3', N: 'N', NEUTRAL: 'N', NULLLEITER: 'N', ACN: 'N' }

/** Außenleiter (L unbestimmt, sonst L1–L3), Neutralleiter, Netzseite hinter Gleichrichter oder Widerstand */
export type MainsRole = 'L' | 'L1' | 'L2' | 'L3' | 'N' | 'prim'
/** Netzspannung am Namen: sure = eindeutig (AC_L, 230V_N, MAINS), sonst nur glaubhaft, wenn mehr dafür spricht (L, N, L1_OUT) */
export function mainsName(n: string): { role: MainsRole; sure: boolean } | null {
  const t = netLeaf(n).replace(/([A-Z])'$/, '$1').split(/[-_ .]+/).filter(Boolean)
  if (!t.length) return null
  let role: MainsRole | undefined, word = false, ac = false
  for (const x of t) {
    if (WORD.test(x)) { word = true; continue }
    if (/^AC(IN|OUT)?\d?$|^ACIN\d?$/.test(x)) { ac = true; continue }
    if (!role && x in PHASE) { role = PHASE[x]; if (x.startsWith('AC') || x === 'NEUTRAL' || x === 'NULLLEITER') word = true; continue }
    if (!SUFFIX.test(x)) return null
  }
  if (role) return { role, sure: word || ac }
  return word && t[0] !== undefined && !/^\d/.test(t[0]) ? { role: 'L', sure: true } : word || ac ? { role: 'L', sure: false } : null
}
/** Schutzleiter */
export const isEarthName = (n: string) => /^(PE|PEN|SCHUTZLEITER|PROTECTIVE[-_ ]?EARTH)([-_ .]?(IN|OUT|\d))?$/.test(netLeaf(n))

/** Was ein Netz seinem Namen nach ist. „rail" ist eine Versorgung; kind nennt die Schienen, die keine gewöhnliche Plusschiene sind:
 *  minus = Rückleiter einer Quelle (BAT-, HV-), ac = Wechselspannung, ref = Bezugsspannung ohne Laststrom */
export interface NetRole {
  role: 'gnd' | 'earth' | 'mains' | 'rail' | 'signal'
  kind?: 'minus' | 'ac' | 'ref'
  /** Spannung aus dem Namen; bei einem Signal nur dessen Pegel (SDA_3V3) – daran liegt keine Versorgung */
  volts?: number
  /** Name nennt Verbraucher und Spannung (LED_5V, FAN_12V): Das kann seine Versorgung sein oder das geschaltete Ende hinter
   *  Widerstand oder Transistor. Als Schiene gilt es erst, wenn die Schaltung dafür spricht (review/voltages.ts) */
  load?: boolean
  /** Steuer-, Mess- oder Datenleitung: Auch zwei Kondensatoren machen daraus keine Versorgung */
  wire?: boolean
}
/** Mess-, Steuer- und Meldeleitungen: nennen eine Schiene nur (EN1V8, 5V_PG, 12V_SENSE, PWR_BTN) */
const CONTROL = /^V?N?(?:EN|ENABLE|PG|PGOOD|PWRGD|GOOD|OK|FAULT|FLT|ERR|MON|MONITOR|SENSE|SNS|SENS|MEAS|MESS|DIV|FB|DET|DETECT|STAT|STATUS|CTRL|SEL|SET|ALERT|IRQ|RST|RESET|SHDN|KEY|BTN|BUTTON|TASTER|VALID|LOW|LEVEL|SYNC|HPD|GATE|BOOT|BST|LX)\d*$/
/** Nur hinter der Spannung ein Signal: Pin des Wandlers, der sie erzeugt (5V_BOOT, 3V3_COMP), Schaltzustand oder Leiter (230V_L, LED_VCC_K) */
const AFTER = /^(?:ON|OFF|ADC|INT|SS|MODE|COMP|ILIM|PHASE|PH|FSW|RT|TH|NTC|TEMP|L[123]?|N|P|PE|K)\d*$/
/** Daten-, Takt- und Stellleitungen: Eine Spannung im Namen ist ihr Pegel. Mit VCC oder VDD im Namen ist es die Versorgung dazu (VDD_TX) */
const BUS = /^(?:SDA|SCL|TXD?|RXD?|MOSI|MISO|SCK|SCLK|CLK|N?CS|DATA|DATEN|SIG|SIGNAL|PWM|DIN|DOUT|AIN\d*|D\d+|IO\d+|GPIO\d+|DP|DM|TMDS|CEC|CAN[HL])\d*$/
/** Verbraucher und Wörter mit zwei Bedeutungen (3V3_INT = intern oder Interrupt, ADC_3V3 = Versorgung oder Messleitung) */
const LOAD = /^(?:LEDS?|RGB|WS28\d\dB?|SK68\d\d|NEOPIXEL|LAMPE?|LICHT|FAN|LUEFTER|LÜFTER|REL|RELAYS?|RELAIS|BUZZER|SUMMER|PUMPE?|HEATER|HEIZUNG|VALVE|VENTIL|SOLENOID|SPULE|COIL|ADC|INT)\d*$/
/** VCC und VDD mit Vor- und Nachsatz: AVDD, IOVDD, VDDQ, VCCINT, VDD33 */
const CHIP = /^\+?(?:[ADPSQ]|IO|HV|LV|USB|DVI)?V(?:CC|DD)([A-Z]{0,4})\d{0,3}(?:P\d+)?[+-]?$/
const NAMED = /^\+?[ADP]?V(?:EE|PP|AA|DC|TT|BUS|IN[AB]?|OUT|SYS|M|MOT|MOTOR|MEM|USB|LOGIC|IO|CORE|LED|LOAD|LAST|DRV|DRIVE|SUP|SUPPLY|S|SB|STBY|RTC|POE|EXT|AUX|MAIN|REG|HV|SOLAR|PV|RAW)\d{0,2}[+-]?$|^[+]?V[+-]$|^\+?V(?:3|5|9|12|15|18|24|33|36|48)$|^HV(?:DC|\d)?[+-]?$/
/** Akku und „PWR": neben einem Verbraucher ist es eine Anzeige (BAT_LED, PWR_LED) */
const FEED = /^\+?[VU]?(?:BATT?(?:ERY|ERIE)?|AKKU)\d?[+-]?$|^(?:PWR|POWER|SUPPLY|DCIN)\d?[+-]?$/
/** Spannung: +5V, 3V3, P3V3, N12V, 12V0, 5VSB, 3V3A, LED3V3 – Vorsatz, Zahl, Nachkommastellen, Nachsatz, Pol */
const VOLT = /^(?:([+-]|[PN](?=\d))|([A-Z]+))?(\d{1,3})V(\d{0,2})([A-Z]*)([+-]?)$/
/** Ohne Nachkommastellen nennt die Zahl nur mit diesen Nachsätzen eine Spannung (12VIN oder 24VAC nicht) */
const VOLT_TAIL = /^(?:A|D|DC|SB|STBY|AUX|USB|ISO|IO|SW)?$/

/** Die eine Stelle, die Versorgung, Signal und Masse am Namen trennt */
export function netRole(n: string): NetRole {
  const leaf = netLeaf(n)
  if (GND_RE.test(leaf)) return { role: 'gnd', volts: 0 }
  if (isEarthName(leaf)) return { role: 'earth', volts: 0 }
  if (mainsName(leaf)?.sure) return { role: 'mains' }
  // „Net-(J1-5V)": von KiCad nach dem Pin benannt. Nur eine Spannung darin sagt etwas über das Netz
  const auto = /^NET-\([^()]*-([^-()]+)\)$/.exec(leaf)
  if (auto) { const r = netRole(auto[1]); return r.role === 'rail' && r.volts !== undefined ? r : { role: 'signal' } }
  // Dezimalkomma und -punkt wie „3V3" lesen, V_IN wie VIN; Bindestrich nur zwischen zwei Teilen trennt (−12V und BAT− behalten ihr Zeichen)
  const t = leaf.replace(/(\d)[.,](\d{1,2})V/g, '$1V$2').replace(/…|\.{2,}/g, '_').replace(/([A-Z0-9+])-(?=[A-Z0-9])/g, '$1_').replace(/(^|[_ ])V_(?=(?:IN|OUT|BATT?|USB|BUS|SYS|MOT|LOAD|LAST|LED|CORE|IO|AUX|EXT|MAIN)(?:[_ .]|$))/g, '$1V')
  const words = t.split(/[_ .@]+/).filter(Boolean)
  let first = -1, chip = false, named = false, feed = false, minus = false, volts: number | undefined, fine = false, load = false, bus = false, control = false
  const word = (w: string, after: boolean) => { if (CONTROL.test(w) || after && AFTER.test(w)) control = true; else if (BUS.test(w)) bus = true; else if (LOAD.test(w)) load = true }
  words.forEach((w, i) => {
    const m = VOLT.exec(w), c = CHIP.exec(w), at = first
    if (m) {
      if (first < 0) first = i
      // „D5V" ist die digitale 5-V-Schiene oder der Pin D5: das entscheidet die Schaltung
      if (m[2] === 'D' && !m[4]) load = true
      else if (m[2]) word(m[2], false)
      if (m[5]) word(m[5], true)
      if (m[6] === '-') minus = true
      else if (!/AC$/.test(m[5]) && (m[4] || VOLT_TAIL.test(m[5])) && (volts === undefined || m[4] && !fine)) { volts = parseFloat(`${m[3]}.${m[4] || 0}`) * (m[1] === '-' || m[1] === 'N' ? -1 : 1); fine = !!m[4] }
    } else if (c && !CONTROL.test(c[1])) { chip = true; if (first < 0) first = i }
    else if (NAMED.test(w)) { named = true; if (first < 0) first = i }
    else if (FEED.test(w)) { feed = true; if (first < 0) first = i }
    else if (/^V\d{1,2}P\d{1,2}$/.test(w)) { volts = +w.slice(1).replace('P', '.'); fine = true; if (first < 0) first = i }
    else word(w, at >= 0)
    if (/-$/.test(w) && first === i) minus = true
  })
  // „+UB", „+24": Ein Plus vor dem Namen meint eine Schiene, außer am Eingang oder Ausgang eines Verstärkers (+IN)
  if (first < 0 && /^\+(?!V?(?:IN|INP|OUT|SIG|S|D|DATA|SPK|LS)\d*(?:_|$))[A-Z0-9]/.test(t) || first < 0 && /^-\d{1,3}$/.test(t)) { first = 0; named = true }
  if (first < 0 && /(?:^|_)DC_(?:IN|JACK|PLUS)(?:_|$)|^DC[+-]$/.test(t)) { first = 0; named = true; minus = /-$/.test(t) }
  if (words.some(w => /^(?:NEG|NEGATIV|MINUS)$/.test(w))) { minus = true; volts = undefined }
  const ref = words.some(w => /^[ADP]?V?REF[A-Z]?\d*$/.test(w))
  const ac = words.some(w => /^V?AC\d?$|\dVAC$/.test(w)) || t.includes('~')
  if (ac) volts = undefined
  // „5V_VIN" ist der Eingang des 5-V-Wandlers, nicht 5 V; „0-10V" ein Messbereich
  if (words.length > 1 && /^VIN$/.test(words[words.length - 1]) && VOLT.test(words[words.length - 2])) volts = undefined
  if (control || words.some((w, i) => w === '0' && VOLT.test(words[i + 1] ?? '')) || first < 0 && words.some(w => AFTER.test(w))) return { role: 'signal', wire: true }
  if (ref && (first >= 0 || /^[ADP]?VREF/.test(t))) return { role: 'rail', kind: 'ref', ...(volts !== undefined ? { volts } : {}) }
  if (first < 0) return { role: 'signal', ...(bus ? { wire: true } : {}) }
  const level = volts !== undefined ? { volts } : {}
  if (bus && !chip) return { role: 'signal', wire: true, ...level }
  if (load && !chip && !named) return volts !== undefined && !feed ? { role: 'signal', ...level, load: true } : { role: 'signal' }
  return { role: 'rail', ...(minus ? { kind: 'minus' as const } : ac ? { kind: 'ac' as const } : {}), ...level }
}
/** Negative Schiene am Namen: −12V, N12V, V−, VEE, VNEG; „VN" nur neben „VP" und „N12" nur neben „P12", sonst sind es Pin- oder Leiternamen.
 *  Rückleiter wie BAT− sind keine: Sie liegen auf dem Bezug der Quelle */
export function negativeRail(n: string, has: (leaf: string) => boolean): boolean {
  const t = netLeaf(n), v = netRole(t).volts; if (v !== undefined && v < 0 || /^-|^V-$|(^|[-_ .])V?(NEG|MINUS)([-_ .]|$)|^[AP]?VEE\d?$/.test(t)) return true
  const m = /^V?N(N|\d{1,2})?$/.exec(t); return !!m && t !== 'N' && has(t.replace(/N/g, 'P'))
}
/** Versorgungsschiene mit Gleichspannung (ohne Masse, Rückleiter und Bezugsspannung) */
export const isSupplyRail = (n: string) => { const r = netRole(n); return r.role === 'rail' && !r.kind }
/** Führt Laststrom: Schienen aller Art samt Rückleiter und Masse */
export const carriesPower = (n: string) => { const r = netRole(n); return r.role === 'gnd' || r.role === 'rail' && r.kind !== 'ref' }
