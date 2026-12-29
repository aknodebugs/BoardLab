// Zusammengehörige Signale am Controller: TX/RX, SDA/SCL, SCK/MOSI/MISO, CAN und die beiden Eingänge einer Motorbrücke
// gehören auf dieselbe Peripherie-Einheit – fertige Firmware spricht eine Einheit an, nicht zwei halbe. ESP32 (alle Arten)
// legt UART, I²C, SPI, TWAI und PWM über die GPIO-Matrix an jeden Pin; dort gilt nichts davon.
// Quellen: STM32F103 ST DS5319 Tab. 5 (ohne Umlegung, CAN umgelegt); RP2040 Datenblatt Kap. 1.4.3 „GPIO Functions" und 4.5.2
// (PWM-Block = GPIO/2 mod 8, Kanal = gerade/ungerade); ATmega328P Datenblatt „Pin Configurations"; ESP8266EX Datenblatt (HSPI).

export type UnitRole = 'tx' | 'rx' | 'sda' | 'scl' | 'sck' | 'mosi' | 'miso' | 'cantx' | 'canrx' | 'pwm'
export type UnitKind = 'UART' | 'I²C' | 'SPI' | 'CAN' | 'PWM'
export interface SignalGroup { id: string; kind: UnitKind; /** Signal → Aufgabe */ roles: Map<string, UnitRole>
  /** Ohne gemeinsame Einheit läuft es nicht bzw. nicht mit üblicher Firmware; sonst (SPI in Software, zwei Zeitgeber) nur ein Nachteil */
  strict: boolean }

const roleOf = (s: string): [UnitKind, UnitRole] | null => {
  const m = /(?:^|_)(TX|RX|SDA|SCL|SCK|MOSI|MISO)$/.exec(s)
  if (m) return /^CAN/.test(s) ? ['CAN', m[1] === 'TX' ? 'cantx' : 'canrx'] : /^[TR]X$/.test(m[1]) ? ['UART', m[1].toLowerCase() as UnitRole] : /^S[DC][AL]$/.test(m[1]) ? ['I²C', m[1].toLowerCase() as UnitRole] : ['SPI', m[1].toLowerCase() as UnitRole]
  return /^M\d+_IN[12]$/.test(s) ? ['PWM', 'pwm'] : null
}
/** Gruppen aus den Signalnamen: RS485_TX/RS485_RX, SD_SCK/SD_MOSI/SD_MISO, M1_IN1/M1_IN2 … Chip-Auswahl und Senderichtung sind gewöhnliche Pins. */
export function signalGroups(signals: string[]): SignalGroup[] {
  const by = new Map<string, SignalGroup>()
  for (const s of signals) {
    const r = roleOf(s); if (!r) continue
    const id = r[0] + ':' + s.replace(/_?(TX|RX|SDA|SCL|SCK|MOSI|MISO|IN[12])$/, '')
    const g = by.get(id) ?? { id, kind: r[0], roles: new Map(), strict: r[0] !== 'SPI' && r[0] !== 'PWM' }
    g.roles.set(s, r[1]); by.set(id, g)
  }
  return [...by.values()].filter(g => g.roles.size > 1)
}

type Unit = [name: string, roles: Partial<Record<UnitRole, string[]>>]
interface UnitTable { units: Unit[]; /** Zeitgeber und Kanal eines PWM-Pins */ timer: Record<string, [timer: string, channel: string]>; /** Zeitgeber, den der Zähleingang ganz belegt */ count: Record<string, string> }
const g = (...n: number[]) => n.map(k => k >= 26 ? `GPIO${k}_ADC${k - 26}` : 'GPIO' + k)
const RP2040: UnitTable = {
  units: [
    ['UART0', { tx: g(0, 12, 16), rx: g(1, 13, 17) }], ['UART1', { tx: g(4, 8, 20), rx: g(5, 9, 21) }],
    ['I2C0', { sda: g(0, 4, 8, 12, 16, 20), scl: g(1, 5, 9, 13, 17, 21) }], ['I2C1', { sda: g(2, 6, 10, 14, 18, 26), scl: g(3, 7, 11, 15, 19, 27) }],
    ['SPI0', { miso: g(0, 4, 16, 20), sck: g(2, 6, 18, 22), mosi: g(3, 7, 19) }], ['SPI1', { miso: g(8, 12, 28), sck: g(10, 14, 26), mosi: g(11, 15, 27) }]
  ],
  timer: Object.fromEntries([...Array.from({ length: 23 }, (_, i) => i), 26, 27, 28].map(n => [g(n)[0], ['PWM' + (n >> 1 & 7), n & 1 ? 'B' : 'A']])),
  count: Object.fromEntries(Array.from({ length: 23 }, (_, i) => i).filter(n => n & 1).map(n => [g(n)[0], 'PWM' + (n >> 1 & 7)]))
}
/** Der einzelne Chip führt alle 30 Pins heraus (Tab. 2 „GPIO Bank 0 Functions") */
const c = (...n: number[]) => n.map(k => k >= 26 ? `GPIO${k}/ADC${k - 26}` : 'GPIO' + k), ALL30 = Array.from({ length: 30 }, (_, i) => i)
const RP2040_CHIP: UnitTable = {
  units: [
    ['UART0', { tx: c(0, 12, 16, 28), rx: c(1, 13, 17, 29) }], ['UART1', { tx: c(4, 8, 20, 24), rx: c(5, 9, 21, 25) }],
    ['I2C0', { sda: c(0, 4, 8, 12, 16, 20, 24, 28), scl: c(1, 5, 9, 13, 17, 21, 25, 29) }], ['I2C1', { sda: c(2, 6, 10, 14, 18, 22, 26), scl: c(3, 7, 11, 15, 19, 23, 27) }],
    ['SPI0', { miso: c(0, 4, 16, 20), sck: c(2, 6, 18, 22), mosi: c(3, 7, 19, 23) }], ['SPI1', { miso: c(8, 12, 24, 28), sck: c(10, 14, 26), mosi: c(11, 15, 27) }]
  ],
  timer: Object.fromEntries(ALL30.map(n => [c(n)[0], ['PWM' + (n >> 1 & 7), n & 1 ? 'B' : 'A']])),
  count: Object.fromEntries(ALL30.filter(n => n & 1).map(n => [c(n)[0], 'PWM' + (n >> 1 & 7)]))
}
const TABLES: Record<string, UnitTable> = {
  rp2040: RP2040_CHIP,
  // ST DS12589 Rev 6, Tab. 13
  stm32g431: {
    units: [
      ['USART3', { tx: ['PB10'], rx: ['PB11'] }], ['USART2', { tx: ['PA2'], rx: ['PA3'] }], ['USART1', { tx: ['PA9'], rx: ['PA10'] }], ['I2C2', { sda: ['PA8'], scl: ['PA9'] }], ['FDCAN1', { cantx: ['PA12'], canrx: ['PA11'] }],
      ['SPI2', { sck: ['PB13'], miso: ['PB14'], mosi: ['PB15'] }], ['SPI1', { sck: ['PA5'], miso: ['PA6'], mosi: ['PA7'] }]
    ],
    timer: { PA8: ['TIM1', '1'], PA9: ['TIM1', '2'], PA10: ['TIM1', '3'], PA6: ['TIM3', '1'], PA7: ['TIM3', '2'], PB0: ['TIM3', '3'], PB1: ['TIM3', '4'], PA1: ['TIM2', '2'], PB7: ['TIM4', '2'], PB9: ['TIM4', '4'], PB14: ['TIM15', '1'], PB15: ['TIM15', '2'] },
    count: { PA0: 'TIM2' }
  },
  pico: RP2040, picow: RP2040,
  stm32f103: {
    units: [
      ['USART3', { tx: ['PB10'], rx: ['PB11'] }], ['USART2', { tx: ['PA2'], rx: ['PA3'] }], ['USART1', { tx: ['PA9'], rx: ['PA10'] }], ['I2C1', { sda: ['PB7'], scl: ['PB6'] }], ['CAN', { cantx: ['PB9'], canrx: ['PB8'] }],
      ['SPI2', { sck: ['PB13'], miso: ['PB14'], mosi: ['PB15'] }], ['SPI1', { sck: ['PA5'], miso: ['PA6'], mosi: ['PA7'] }]
    ],
    timer: { PA8: ['TIM1', '1'], PA9: ['TIM1', '2'], PA10: ['TIM1', '3'], PA6: ['TIM3', '1'], PA7: ['TIM3', '2'], PB0: ['TIM3', '3'], PB1: ['TIM3', '4'], PA1: ['TIM2', '2'] },
    count: { PA0: 'TIM2' }
  },
  atmega328: {
    units: [['USART0', { tx: ['PD1'], rx: ['PD0'] }], ['TWI', { sda: ['PC4'], scl: ['PC5'] }], ['SPI', { sck: ['PB5'], mosi: ['PB3'], miso: ['PB4'] }]],
    timer: { PD6: ['Timer0', 'A'], PD5: ['Timer0', 'B'], PB1: ['Timer1', 'A'], PB2: ['Timer1', 'B'], PD3: ['Timer2', 'B'] },
    count: { PD5: 'Timer1' }
  },
  // I²C und PWM laufen beim ESP8266 in Software an jedem Pin; SPI hat eine freie Einheit
  esp8266: { units: [['HSPI', { sck: ['GPIO14'], mosi: ['GPIO13'], miso: ['GPIO12'] }]], timer: {}, count: {} }
}

export interface PinUse { signal: string; pin: string; need?: string }
/** Mögliche Belegungen einer Gruppe, jede ganz auf einer Einheit: [Einheit, Signal → Pin]. null = der Controller legt sie frei. */
export function groupChoices(mcu: string, gr: SignalGroup, can: (signal: string, pin: string) => boolean): { unit: string; pins: Map<string, string> }[] | null {
  const t = TABLES[mcu]; if (!t) return null
  const sig = [...gr.roles.keys()]
  if (gr.kind === 'PWM') {
    const all = Object.entries(t.timer); if (!all.length) return null
    return all.flatMap(([p, a]) => can(sig[0], p) ? all.filter(([q, b]) => q !== p && b[0] === a[0] && b[1] !== a[1] && can(sig[1], q)).map(([q]) => ({ unit: a[0], pins: new Map([[sig[0], p], [sig[1], q]]) })) : [])
  }
  if (mcu === 'esp8266' && gr.kind !== 'SPI') return null
  return t.units.flatMap(([unit, roles]) => {
    let list: Map<string, string>[] = [new Map()]
    for (const s of sig) list = list.flatMap(m => (roles[gr.roles.get(s)!] ?? []).filter(p => can(s, p)).map(p => new Map([...m, [s, p]])))
    return list.map(pins => ({ unit, pins }))
  })
}
/** Einheit einer Gruppe bei dieser Belegung; undefined = über mehrere Einheiten verteilt (oder der Controller kennt keine) */
export const unitOf = (mcu: string, gr: SignalGroup, pinOf: (signal: string) => string | undefined): string | undefined =>
  groupChoices(mcu, gr, (s, p) => pinOf(s) === p)?.[0]?.unit

/** Verstöße einer Belegung: Gruppen über mehrere Einheiten, zwei Gruppen auf einer Einheit, zwei PWM-Signale auf einem Kanal, Zähler und PWM auf einem Zeitgeber. */
export function unitProblems(mcu: string, uses: PinUse[]): { text: string; signals: string[]; strict: boolean }[] {
  const t = TABLES[mcu]; if (!t) return []
  const out: { text: string; signals: string[]; strict: boolean }[] = [], pin = new Map(uses.map(u => [u.signal, u.pin])), busy = new Map<string, string[]>()
  for (const gr of signalGroups(uses.map(u => u.signal))) {
    const sig = [...gr.roles.keys()]; if (groupChoices(mcu, gr, () => true) === null) continue
    const unit = unitOf(mcu, gr, s => pin.get(s))
    if (!unit) { out.push({ text: `${sig.join('/')} liegen nicht auf derselben ${gr.kind}-Einheit (${sig.map(s => pin.get(s)).join(', ')})`, signals: sig, strict: gr.strict }); continue }
    if (gr.kind === 'PWM') continue
    const other = busy.get(unit); if (other) out.push({ text: `${sig.join('/')} und ${other.join('/')} liegen beide auf ${unit}`, signals: sig, strict: true }); else busy.set(unit, sig)
  }
  const pwm = uses.filter(u => u.need === 'pwm' && t.timer[u.pin]), slot = new Map<string, string>()
  for (const u of pwm) { const k = t.timer[u.pin].join(' Kanal '), o = slot.get(k); if (o) out.push({ text: `${o} und ${u.signal} liegen beide auf ${k} und können nur gleich laufen`, signals: [u.signal], strict: true }); else slot.set(k, u.signal) }
  for (const c of uses.filter(u => u.need === 'cnt')) for (const u of pwm) if (t.count[c.pin] && t.count[c.pin] === t.timer[u.pin][0]) out.push({ text: `${c.signal} zählt mit ${t.count[c.pin]}, dort liegt auch die PWM von ${u.signal}`, signals: [u.signal], strict: true })
  return out
}
/** Regeln für den Pintausch nach der Lage (layout/pinswap.ts) */
export function swapRules(mcu: string, gpio: { signal: string; pin: string; need?: string; allowed?: string[] }[]): { bad: (pins: Record<string, string>) => number; sets: Record<string, string>[] } {
  const by = new Map(gpio.map(x => [x.signal, x]))
  return {
    bad: pins => unitProblems(mcu, gpio.map(x => ({ signal: x.signal, pin: pins[x.signal] ?? x.pin, need: x.need }))).length,
    sets: signalGroups(gpio.map(x => x.signal)).flatMap(gr => (groupChoices(mcu, gr, (s, p) => !!by.get(s)?.allowed?.includes(p)) ?? []).map(c => Object.fromEntries(c.pins)))
  }
}
