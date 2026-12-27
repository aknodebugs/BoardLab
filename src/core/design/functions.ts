// Was die Platine können muss, als Liste statt als Satz. Der Assistent versteht den Wunsch besser als jede Wortliste und gibt die Funktionen
// strukturiert mit (plan_design, functions); BoardLab zählt sie am Plan nach. Dazu die Trennung von Haupt- und Nebensache: Fehlt eine
// Hauptfunktion, sperrt das die Platine, bis neu geplant ist oder der Nutzer es mit Begründung so will.
import type { DesignPlan } from './plan'
import { VNH5019 } from './bridge'
import { DRV8871, motorDriver } from './modules'
import type { FullCoverage } from './wish'
import { controllerById, controllerShort } from './controllers'
import { ledsFor } from './pixels'
import { cellsAtTerminal, missingLabel, type Requirements } from './requirements'
import { inText, near, ntcIn, unitValue } from './fnValues'

export const FN_KINDS = ['motor', 'esc', 'stepper', 'servo', 'load', 'relay', 'fan4', 'led', 'led_strip', 'buzzer', 'button', 'input', 'estop', 'encoder', 'analog', 'loop420', 'ntc', 'climate', 'sensor', 'imu', 'display', 'sd', 'rfid', 'can', 'rs485', 'i2c', 'radio', 'lora', 'usb_data', 'battery', 'charger', 'solar', 'supply_in', 'supply_out', 'current_sense', 'voltage_sense', 'signal_in', 'other'] as const
export type FnKind = typeof FN_KINDS[number]
export interface Fn { kind: FnKind; name?: string; count?: number; volts?: number; amps?: number }
/** Fehlende Hauptfunktion: was, und wie es dazukommt */
export interface Gap { what: string; how: string; /** Der Nutzer hat eine schwächere Ausführung gewählt: sperrt nicht, bleibt als bewusste Abweichung sichtbar */ chosen?: true }

/** Streifen, die ein Eintrag led_strip meint: bis 7 zählt die Zahl Streifen, darüber die LEDs eines Streifens */
export const stripsOf = (f: Pick<Fn, 'count'>): number => f.count && f.count < 8 ? f.count : 1
const n = (plan: DesignPlan, re: RegExp) => plan.blocks.filter(b => re.test(b.block.id)).length
const has = (r: Requirements, f: string) => (r.features as string[]).includes(f) || !!(r.extras as string[] | undefined)?.includes(f)
const MOTOR = /^motor(?:_1|_hv|_big|_ls)?$/, LOAD = /^(?:lowside|highside|relay)$/
interface Kind { name: string; count: (p: DesignPlan, r: Requirements) => number; how: string }
const KIND: Record<Exclude<FnKind, 'other'>, Kind> = {
  motor: { name: 'Motorausgang', count: (p, r) => n(p, MOTOR) ? r.counts.motor : r.esc ?? 0, how: 'requirements features motor, counts.motor, motorVoltage, motorCurrent' },
  esc: { name: 'ESC-Anschluss', count: p => n(p, /^j_esc\d/), how: 'requirements esc' },
  stepper: { name: 'Schrittmotortreiber', count: p => n(p, /^stepper/), how: 'requirements extras stepper, counts.stepper, stepperType, stepperCurrent' },
  servo: { name: 'Servo-Anschluss', count: p => n(p, /^servo/), how: 'dreipolige Stiftleiste mit eigener 5-V-Versorgung von Hand' },
  load: { name: 'Lastausgang', count: p => n(p, LOAD), how: 'requirements features load, counts.load, loadCurrent' },
  relay: { name: 'Relais', count: p => n(p, LOAD), how: 'requirements features load, counts.load, relayAmps für Relais auf der Platine' },
  fan4: { name: 'Anschluss für 4-poligen Lüfter (PWM und Tacho)', count: p => n(p, /^fan4/), how: 'requirements extras fan4, counts.fan4 (12-V-Netzteil)' },
  led: { name: 'LED', count: (p, r) => has(r, 'led') ? r.counts.led : n(p, /^pwrled/), how: 'requirements features led, counts.led' },
  led_strip: { name: 'Ausgang für adressierbare LEDs', count: p => n(p, /^ledstrip/), how: 'requirements extras pixel, counts.pixel (LEDs zusammen), counts.strip (Streifen)' },
  buzzer: { name: 'Summerausgang', count: p => n(p, /^(?:lowside|highside|buzzer)$/), how: 'ein Lastausgang mehr (counts.load)' },
  button: { name: 'Taster', count: p => n(p, /^button/), how: 'requirements extras button, counts.button' },
  input: { name: 'Schalteingang', count: p => n(p, /^input/), how: 'requirements extras inputs, counts.input' },
  estop: { name: 'Not-Aus-Eingang', count: p => n(p, /^estop/), how: 'requirements extras estop (nicht zertifiziert)' },
  encoder: { name: 'Drehgeber', count: p => n(p, /^encoder/), how: 'requirements extras encoder, counts.encoder' },
  analog: { name: 'Analogeingang', count: p => n(p, /^(?:ana_in|loop420)/), how: 'requirements extras ana_in, counts.ana_in, anaRange 3.3|5|10' },
  loop420: { name: '4–20-mA-Eingang', count: p => n(p, /^loop420/), how: 'Bürde, Filter und Schutz am ADC-Pin von Hand' },
  ntc: { name: 'NTC-Eingang', count: p => n(p, /^ntc_in/), how: 'requirements extras ntc_in, counts.ntc_in, ntcR 10000|100000' },
  climate: { name: 'Temperatur- oder Klimasensor', count: p => n(p, /^(?:env|bme280|i2c|ntc_in)/), how: 'requirements extras env oder features i2c' },
  sensor: { name: 'Sensor', count: p => n(p, /^(?:env|bme280|i2c|ana_in|ntc_in|imu)/), how: 'Art genauer nennen: climate, analog, imu, input' },
  imu: { name: 'Lagesensor', count: p => n(p, /^imu/), how: 'requirements extras imu' },
  display: { name: 'Anzeige', count: p => n(p, /^(?:oled|j_oled)/), how: 'requirements extras oled' },
  sd: { name: 'SD-Kartenhalter', count: p => n(p, /^sd/), how: 'requirements extras sd' },
  rfid: { name: 'RFID-Anschluss', count: p => n(p, /^(?:rfid|j_rfid)/), how: 'requirements extras rfid' },
  can: { name: 'CAN-Bus', count: (_p, r) => +has(r, 'can'), how: 'requirements features can' },
  rs485: { name: 'RS-485', count: (_p, r) => +has(r, 'rs485'), how: 'requirements features rs485' },
  i2c: { name: 'I²C-Anschluss', count: (_p, r) => +has(r, 'i2c'), how: 'requirements features i2c' },
  radio: { name: 'WLAN oder Bluetooth', count: (_p, r) => +!!controllerById(r.mcu)?.radio, how: 'Controller mit Funk wählen (requirements mcu)' },
  lora: { name: 'LoRa-Funk', count: p => n(p, /^lora/), how: 'LoRa-Modul an SPI von Hand' },
  usb_data: { name: 'USB-Datenanschluss', count: (_p, r) => +(has(r, 'usb-serial') || !!controllerById(r.mcu)?.usb), how: 'requirements features usb-serial' },
  battery: { name: 'Akkuversorgung', count: (_p, r) => +(r.power.source === 'battery' || r.power.source === 'dc' && /akku|batter|lipo|\d\s?s\b|bordnetz/i.test(r.summary)), how: 'requirements power.source battery, mehrzellige Akkus als dc mit vMin und vMax' },
  charger: { name: 'Laderegler', count: p => n(p, /^lipo/), how: 'requirements features lipo' },
  solar: { name: 'Solar-Laderegler', count: p => n(p, /^solar/), how: 'fertiges Solarlademodul vor den Eingang' },
  supply_in: { name: 'Versorgungseingang', count: () => 1, how: 'requirements power' },
  supply_out: { name: 'geregelter Ausgang', count: (_p, r) => r.rails.length, how: 'requirements rails, railCurrent' },
  current_sense: { name: 'Strommessung', count: p => n(p, /^isense/), how: 'requirements extras isense' },
  voltage_sense: { name: 'Spannungsmessung', count: p => n(p, /^vsense/), how: 'requirements extras vsense' },
  signal_in: { name: 'Zähl- oder Frequenzeingang', count: p => n(p, /^signal/), how: 'requirements extras signal' }
}
/** Funktionsliste aus dem Werkzeugaufruf: nur brauchbare Einträge, der Rest wird genannt */
export function readFns(list: readonly unknown[] | undefined): { fns: Fn[]; bad: string[] } {
  const fns: Fn[] = [], bad: string[] = [], pos = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined
  for (const x of list ?? []) {
    const f = x as Partial<Fn>
    if (!FN_KINDS.includes(f?.kind as FnKind) || f.kind === 'other' && !f.name?.trim()) { bad.push(`functions: ${JSON.stringify(x).slice(0, 80)} – kind fehlt oder ist unbekannt, bei other gehört name dazu.`); continue }
    fns.push({ kind: f.kind!, ...(f.name?.trim() ? { name: f.name.trim().slice(0, 80) } : {}), ...(pos(f.count) ? { count: Math.round(f.count!) } : {}), ...(pos(f.volts) ? { volts: f.volts } : {}), ...(pos(f.amps) ? { amps: f.amps } : {}) })
    // „Signal 0–10 V", „LED-Streifen 12 V 3 A": Werte im Namen gelten wie eigene Felder
    const last = fns[fns.length - 1], s = last.name ?? ''
    if (last.kind !== 'other') {
      const v = unitValue(s, 'v'), a = last.kind === 'loop420' ? undefined : unitValue(s, 'a')
      if (last.volts === undefined && v && v <= 60) last.volts = v
      if (last.amps === undefined && a) last.amps = a
    }
  }
  return { fns, bad }
}
const numberSaid = (t: string, v: number) => inText(t, v), valueSaid = (t: string, v: number, unit: 'A' | 'V') => inText(t, v, unit.toLowerCase())
const de = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
/** Liste gegen den Plan: was fehlt, zu wenige sind oder zu klein ausgelegt ist – und was zu viel gebaut würde. said: Felder, die der Nutzer selbst beantwortet hat; dort gilt seine Antwort */
/** Kein Treiber im Baukasten für diesen Motor: die Grenze nennen statt eines Feldes, das nichts ändert */
function noDriver(fns: readonly Fn[], r: Requirements): string {
  const f = fns.find(x => x.kind === 'motor'), v = f?.volts ?? r.motorVoltage, a = f?.amps ?? r.motorCurrent
  if (!v || !a || motorDriver(v * 0.9, v * 1.1, r.power.source === 'dc', a, a)) return ''
  return `Für ${de(v)} V und ${de(a)} A dauernd gibt es im Baukasten keinen Motortreiber: DRV8871 bis ${de(DRV8871.amps)} A dauernd (6,5–30 V), VNH5019 bis ${de(VNH5019.amps)} A nur an 12 V. Auswege: 12-V-Motor nehmen, den Motorstrom prüfen (Dauerstrom statt Anlaufstrom) oder einen fertigen Motortreiber außen anschließen.`
}
export function checkFns(list: readonly Fn[], plan: DesignPlan, said: readonly string[] = []): Gap[] {
  const own = (re: RegExp) => said.some(f => re.test(f)), text = plan.req.summary.toLowerCase(), any = own(/^(?:aendern|anzahl)$/), out: Gap[] = [], r = plan.req, sum = new Map<FnKind, number>()
  const free: [RegExp, RegExp][] = [[/^(?:load|relay|buzzer)$/, /^(?:counts\.load|relais\.|exit\.last)/], [/^motor$/, /^(?:counts\.motor|drohne\.motor|exit\.motor)/], [/^led$/, /^counts\.led/], [/^button$/, /^(?:counts\.button|exit\.fehlt\.\d+ Taster)/], [/^input$/, /^counts\.input/], [/^(?:supply_in|battery)$/, /^(?:power|akku\.art|batterie\.art|cells|acSupply|exit\.fehlt\.LiFePO4)/]]
  /** Der Nutzer hat zu dieser Art selbst geantwortet. Entschieden ist der Punkt nur, solange die Funktion überhaupt gebaut wird */
  const decided = (k: FnKind) => any && !/^(?:supply_in|battery)$/.test(k) || free.some(([x, a]) => x.test(k) && own(a))
  /** Was der Satz selbst verlangt, bleibt neben der Antwort als bewusste Abweichung stehen; was nur in der Liste stand, hat die Antwort berichtigt */
  const put = (what: string, how: string, by: boolean, inWish: boolean) => { if (!by) out.push({ what, how }); else if (inWish) out.push({ what, how, chosen: true }) }
  const fns = list
  // bei Streifen zählt eine große Zahl die LEDs, nicht die Ausgänge
  for (const f of fns) if (f.kind !== 'other') sum.set(f.kind, (sum.get(f.kind) ?? 0) + (f.kind === 'led_strip' ? stripsOf(f) : f.count ?? 1))
  const pins = (k: FnKind) => sum.get(k) ?? 0
  for (const [k, want] of sum) {
    const d = KIND[k as Exclude<FnKind, 'other'>], who = fns.filter(f => f.kind === k).map(f => f.name).filter(Boolean).join(', ')
    let got = d.count(plan, r)
    // Lastausgänge teilen sich Lasten, Relais und Summer
    if (k === 'relay') got -= pins('load'); if (k === 'buzzer') got -= pins('load') + pins('relay')
    if (got < 0) got = 0
    // „Autobatterie", „6 AA" stehen nur in der Liste, nicht im Satz: Sie speisen die Platine über die Klemme
    if (k === 'battery' && !got && r.power.source === 'dc' && fns.some(f => f.kind === k && !!f.name && cellsAtTerminal(f.name.toLowerCase()))) got = 1
    // eine Schiene oder ein Bus reicht für mehrere Teilnehmer; can, rs485: jede gezählte Schnittstelle braucht ihren eigenen Transceiver
    const need = /^(?:i2c|radio|usb_data|battery|charger|supply_in|supply_out|climate|sensor|current_sense|voltage_sense|solar)$/.test(k) ? 1 : want
    if (got < need) put(`${d.name}${who ? ` (${who})` : ''}${got > 0 || need > 1 ? `: ${need} gewünscht, ${got} geplant` : ''}`, (k === 'motor' && noDriver(fns, r)) || d.how, got > 0 && decided(k), numberSaid(text, need))
  }
  const loads = pins('load') + pins('relay') + pins('buzzer'), built = n(plan, LOAD)
  if (loads && built > loads && !decided('load') && fns.every(f => !/^(?:load|relay|buzzer)$/.test(f.kind) || f.count)) out.push({ what: `zu viele Lastausgänge: ${loads} gewünscht, ${built} geplant`, how: `requirements counts.load ${loads}` })
  for (const f of fns) {
    const who = f.name ?? (f.kind === 'other' ? '' : KIND[f.kind].name), by = (re: RegExp) => own(re) || any
    const low = (have: number | undefined, unit: 'A' | 'V', v: number | undefined, how: string, user = false) => { if (v !== undefined && (have ?? 0) < v * 0.98) put(`${who}: ${de(v)} ${unit} gewünscht, ausgelegt für ${de(have ?? 0)} ${unit}`, how, user, valueSaid(text, v, unit)) }
    /** Spannung, die aus dem Eingang kommt */
    const fed = (how: string, label = who) => { if (f.volts && (f.volts < r.power.vMin * 0.97 - 0.1 || f.volts > r.power.vMax * 1.03 + 0.1)) put(`${label}: ${de(f.volts)} V gewünscht, geplant ${de(r.power.vMin)}–${de(r.power.vMax)} V`, how, by(/^(?:power|akku\.art|cells|acSupply|loadVoltage)/), valueSaid(text, f.volts, 'V')) }
    if (f.kind === 'load' && n(plan, LOAD)) { low(r.loadCurrent ?? 0.5, 'A', f.amps, 'requirements loadCurrent', by(/^(?:loadCurrent|exit\.last)/)); fed('Lasten hängen an der Eingangsspannung: requirements power') }
    if (f.kind === 'buzzer' && n(plan, LOAD)) { low(r.loadCurrent ?? 0.5, 'A', f.amps, 'requirements loadCurrent', by(/^loadCurrent/)); fed('Summer hängt an der Eingangsspannung: requirements power') }
    if (f.kind === 'relay' && r.relayAmps !== undefined) low(r.relayAmps, 'A', f.amps, 'requirements relayAmps', by(/^relais\./))
    if (f.kind === 'motor' && n(plan, MOTOR)) {
      if (!by(/^motor\.strom/)) low(Math.max(r.motorCurrent ?? 0, r.motorRun ?? 0) || 1.5, 'A', f.amps, 'requirements motorCurrent', by(/^(?:motorCurrent|exit\.motor)/))
      if (f.volts && !near(r.motorVoltage ?? NaN, f.volts, 0.05)) { if (r.motorVoltage) put(`${who}: ${de(f.volts)} V gewünscht, geplant ${de(r.motorVoltage)} V`, 'requirements motorVoltage', by(/^(?:motorVoltage|exit\.motor)/), valueSaid(text, f.volts, 'V')); else fed('requirements motorVoltage') }
    }
    if (f.kind === 'stepper' && n(plan, /^stepper/)) { low(r.stepperCurrent ?? 1, 'A', f.amps, 'requirements stepperCurrent'); fed('requirements power') }
    if (f.kind === 'analog' && n(plan, /^ana_in/) && f.volts) low(r.anaRange ?? 3.3, 'V', Math.min(f.volts, f.volts <= 3.4 ? 3.3 : f.volts), 'requirements anaRange 3.3, 5 oder 10')
    if (f.kind === 'fan4' && n(plan, /^fan4/)) { low(1.5, 'A', f.amps, 'zwei Anschlüsse nehmen oder den Lüfter extern versorgen'); fed('requirements power') }
    if (f.kind === 'led_strip' && n(plan, /^ledstrip/)) {
      if (f.volts && !near(f.volts, 5, 0.1)) out.push({ what: `${who}: ${de(f.volts)} V gewünscht, der Datenausgang ist für 5-V-Streifen`, how: 'Streifen mit 5 V wählen oder die Versorgung des Streifens außen anschließen' })
      // Passt der Strom zur Zahl der LEDs, klärt die Frage nach der Einspeisung, wie viel davon über die Platine fließt
      if (!by(/^led\.einspeisung/) && !(r.counts.pixel && f.amps && f.amps <= r.counts.pixel * 0.066)) low(r.pixelCurrent ?? ledsFor(r.counts) * 0.06, 'A', f.amps, 'requirements pixelCurrent', by(/^exit\.led/))
      if ((f.count ?? 0) >= 8 && r.counts.pixel && r.counts.pixel < f.count!) put(`${who}: ${f.count} LEDs gewünscht, gerechnet mit ${r.counts.pixel}`, 'requirements counts.pixel', false, true)
    }
    if (f.kind === 'input' && n(plan, /^input/) && f.volts && f.volts > 30) out.push({ what: `${who}: ${de(f.volts)} V gewünscht, die Eingänge sind bis 30 V ausgelegt`, how: 'Koppelrelais oder Spannungsteiler davor setzen' })
    if (f.kind === 'estop' && n(plan, /^estop/)) fed('requirements power')
    if (f.kind === 'current_sense' && n(plan, /^isense/)) low(r.senseCurrent ?? 0, 'A', f.amps, 'requirements senseCurrent', by(/^senseCurrent/))
    if (f.kind === 'voltage_sense' && n(plan, /^vsense/)) low(r.power.vMax, 'V', f.volts, 'gemessen wird die Eingangsspannung; für andere Spannungen einen Teiler ergänzen')
    if (f.kind === 'supply_out') { low(r.railCurrent ?? (f.amps && f.amps <= 0.5 ? f.amps : 0.5), 'A', f.amps, 'requirements railCurrent', by(/^(?:railCurrent|exit\.schiene)/)); if (f.volts && !r.rails.some(v => Math.abs(v - f.volts!) < 0.15)) put(`${who}: ${de(f.volts)} V gewünscht, geplant ${r.rails.map(de).join(' und ') || 'keine Schiene'} V`, 'requirements rails', by(/^vout/), valueSaid(text, f.volts, 'V')) }
    if (f.kind === 'supply_in') fed('requirements power', 'Versorgung')
    // eine Zelle: Nenn- oder Ladeschlussspannung
    if (f.kind === 'battery' && !(r.power.source === 'battery' && f.volts && f.volts <= 4.3)) fed('requirements power', 'Akku')
    if (f.kind === 'ntc' && n(plan, /^ntc_in/)) { const g = ntcGap(plan, ntcIn(`NTC ${f.name ?? ''}`).ohm); if (g) out.push(g) }
    if (f.kind === 'other' && !plan.blocks.some(b => `${b.block.id} ${b.block.title}`.toLowerCase().includes(f.name!.toLowerCase()))) out.push({ what: f.name!, how: 'dafür kennt BoardLab keinen Baustein; Weg von Hand mit search_library und schematic_apply' })
  }
  // derselbe Fühlerwert aus Satz und Liste nur einmal
  return out.filter((g, i) => out.findIndex(x => x.what === g.what) === i)
}
/** Nennwiderstand des Fühlers gegen den gebauten Eingang */
export function ntcGap(plan: DesignPlan, ohm: number | undefined): Gap | undefined {
  const b = plan.blocks.find(x => /^ntc_in/.test(x.block.id))?.block; if (!b || !ohm) return undefined
  const k = de(ohm / 1000), text = `${b.title} ${b.descr}`
  return new RegExp(`(?<![\\d,.])${k}\\s*k\\s*(?:Ω|ohm)`, 'i').test(text) ? undefined : { what: `NTC-Eingang für ${k} kΩ gewünscht, gebaut ist ${/\d+(?:,\d+)?\s*k\s*Ω/.exec(b.title)?.[0] ?? 'ein anderer Wert'} (die Firmware zeigte falsche Temperaturen)`, how: `Fühler mit dem gebauten Wert nehmen oder den Vorwiderstand am Eingang mit set_part_fields an ${k} kΩ anpassen` }
}
/** Was bei dieser Art am Feld nichts bewirkt, mit Grund; fehlt das Feld hier, wird es übernommen oder verglichen (feed.ts, checkFns) */
const NO_USE: Partial<Record<FnKind, Partial<Record<'count' | 'volts' | 'amps', string>>>> = (() => {
  const own = 'der Baustein hat seine eigene Versorgung', small = 'der Verbrauch ist im Baustein schon eingerechnet', bus = 'am selben Bus, ein Anschluss für alle', once = 'gebaut wird einer', none = 'dafür gibt es keinen Baustein'
  const V = { volts: own }, A = { amps: small }, all = { count: none, volts: none, amps: none }
  return {
    esc: { volts: 'die Regler hängen direkt am Akku', amps: 'der Motorstrom läuft nicht über die Platine' }, servo: { volts: none, amps: none }, relay: { volts: 'Spule liegt an der Eingangsspannung, Kontaktspannung am Relais selbst prüfen', amps: 'Kontaktstrom am externen Relais prüfen' },
    led: { ...V, ...A }, button: { ...V, amps: 'Taster schalten nur Signalströme' }, input: { amps: 'Eingänge führen nur Signalströme' }, estop: { count: once, amps: 'der Kreis führt nur Signalstrom' }, encoder: { ...V, ...A }, analog: { amps: 'Analogeingänge messen Spannung; 4–20 mA ist loop420' },
    loop420: { volts: none, amps: none }, ntc: { ...V, ...A }, climate: { count: bus, ...V, ...A }, sensor: { count: bus, ...V, ...A }, imu: { ...V, ...A }, display: { ...V, ...A }, sd: { ...V, ...A }, rfid: { ...V, ...A }, can: { volts: 'der Transceiver läuft an 3,3 V', ...A }, rs485: { volts: 'der Transceiver läuft an 3,3 V', ...A }, i2c: { count: bus, ...V, ...A },
    radio: { count: once, ...V, ...A }, lora: { volts: none, amps: none }, usb_data: { count: once, volts: 'USB hat 5 V', amps: 'Strom über USB gehört zu supply_in' }, battery: { count: 'Zahl der Zellen steht in volts', amps: 'der Akku muss den gerechneten Strom liefern (net_currents)' }, charger: { count: once, volts: 'geladen wird mit 5 V aus USB', amps: 'der Ladestrom liegt fest bei 0,49 A' },
    solar: all, supply_in: { count: once }, supply_out: { count: 'eine Klemme je Spannung' }, current_sense: { count: once, volts: 'gemessen wird an der Eingangsspannung' }, voltage_sense: { count: once, amps: 'eine Spannungsmessung führt keinen Strom' }, signal_in: { volts: 'Eingangsbereich siehe Baustein', amps: 'der Eingang führt nur Signalstrom' }
  }
})()
/** Ausgefüllte Felder ohne Wirkung auf den Plan. Was ohnehin passt (Stückzahl 1, eine vorhandene Spannung), bleibt still */
export function unusedFields(fns: readonly Fn[], plan: DesignPlan): string[] {
  const r = plan.req, out: string[] = []
  for (const f of fns) {
    if (f.kind === 'other') { for (const k of ['count', 'volts', 'amps'] as const) if (f[k] && !(k === 'count' && f[k] === 1)) out.push(`${f.name}: ${k} ${de(f[k]!)} (${NO_USE.solar!.count})`); continue }
    const who = f.name ?? KIND[f.kind].name, no = NO_USE[f.kind] ?? {}
    for (const k of ['count', 'volts', 'amps'] as const) {
      const v = f[k], why = no[k]; if (!v || !why) continue
      if (k === 'count' && v === 1) continue
      if (k === 'volts' && (r.rails.some(x => near(x, v, 0.05)) || v >= r.power.vMin * 0.97 && v <= r.power.vMax * 1.03)) continue
      if (f.kind === 'relay' && k === 'amps' && r.relayAmps !== undefined) continue
      out.push(`${who}: ${k === 'count' ? `Zahl ${v}` : `${de(v)} ${k === 'volts' ? 'V' : 'A'}`} (${why})`)
    }
    // Strom der Quelle gegen das, was die Platine zieht
    if (f.kind === 'supply_in' && f.amps) { const need = sourceNeed(plan); out.push(`${who}: ${de(f.amps)} A der Quelle (${need > f.amps * 1.02 ? `reicht nicht: gerechnet sind bis zu ${de(need)} A` : `reicht, gerechnet sind bis zu ${de(need)} A`})`) }
  }
  return [...new Set(out)]
}
/** Größter gerechneter Strom aus der Quelle (A) */
export const sourceNeed = (plan: DesignPlan): number => Math.max(0, ...['VBUS', 'VIN_EXT', 'VIN_RAW', 'VIN', 'V_BAT'].map(k => plan.netCurrents[k] ?? 0))

/** Offene Punkte, ohne die die Platine ihre Aufgabe trotzdem erfüllt: Umgebung, Mechanik, Nachweise, Beschriftung, Angaben für die Firmware */
const SIDE = /^(?:Platinenmaß|Befestigungsl|Prüfpunkte|Beschriftung|Schutz gegen Feuchte|Einsatz draußen|Betrieb im Fahrzeug|Temperaturbereich|Nachweis|Hutschiene|Laufzeit|Flugfähigkeit|Tiefentladung|Kurzschlussschutz|handlötfreundliche|Sicherung je|Busschutz|Pico\b|Mikrocontroller|Drehzahl|Eingangsschutz|Akkuleitung|„)|Leitungslänge|Temperaturbereich wird|Maß nicht|Zeitangabe|Leistung ist nirgends|Widerstandswert|\((?:sek|min|std|stund|tag)/i
/** genannte Ströme und Spannungen sperren schon als eigene Forderung (unmet) */
const NUMBER = /^-?\d+(?:[.,]\d+)?\s*-?\s*(?:m?a|v|volt|ampere|mm|cm|m|meter|grad|°c|hz|khz|mhz|ohm|s|sek\w*|min\w*|h|stunden?|tagen?|tage|wochen?|jahre?)\b/i
/** Satzteile, deren Fehlen die Platine nicht unbrauchbar macht */
const SOFT_NEED = /^(?:Nachweis|Melde-LED|Controller für|Meldeweg|PWM|Bauform|Anzeige|Speicher|SD-Karte|Relais oder Eingang|geschalteter Ausgang)/
/** offener Punkt aus dem Satz → Art in der Liste: Dieselbe Lücke soll nicht zweimal dastehen */
const SAME: [RegExp, RegExp][] = [[/schrittmotor/i, /^Schrittmotor/], [/potentiometer|analog|bodenfeucht/i, /^(?:Analogeingang|4–20-mA|NTC)/], [/4-polig/i, /^Anschluss für 4-pol/], [/^\d+ Taster/, /^Taster/], [/motortreiber/i, /^Motorausgang/], [/drehgeber/i, /^Drehgeber/], [/NTC/, /^NTC/], [/solar/i, /^Solar/], [/lora/i, /^LoRa/], [/not-?aus/i, /^Not-Aus/]]
/** Hauptfunktionen, die fehlen. decided: Punkte, die der Nutzer ausdrücklich so entschieden hat */
export function mainGaps(cov: Pick<FullCoverage, 'open' | 'by_hand' | 'unassigned' | 'unmet'>, fns: readonly Fn[], plan: DesignPlan, decided: readonly string[] = [], said: readonly string[] = []): Gap[] {
  const label = (o: string) => o.replace(/\s*\((?!mehr).*$/, '').trim(), done = decided.map(d => missingLabel(d).toLowerCase())
  const out: Gap[] = checkFns(fns, plan, said)
  for (const o of cov.open) {
    const l = label(o)
    if (/^Nicht zugeordnet/.test(o)) continue
    // Der Nutzer hat die Frage dazu mit „ohne das bauen, von Hand ergänzen" beantwortet: bleibt als offener Punkt stehen, sperrt aber nicht
    if (said.includes('offen') && /\((?:keinem Baustein zugeordnet|kein Baustein dafür)\)/.test(o)) continue
    if (SIDE.test(o) || NUMBER.test(l) || done.some(d => d.length > 2 && (l.toLowerCase().includes(d) || d.includes(l.toLowerCase())))) continue
    if (SAME.some(([a, g]) => a.test(l) && out.some(x => g.test(x.what)))) continue
    if (!out.some(x => x.what.toLowerCase().includes(l.toLowerCase()))) out.push({ what: /gebaut ist|geplant|bis/.test(o) ? o : l, how: cov.by_hand.find(h => o.startsWith(h.what))?.how ?? '' })
  }
  for (const u of cov.unassigned) if (u.needs && !SOFT_NEED.test(u.needs)) out.push({ what: `„${u.quote}"`, how: `nötig: ${u.needs}` })
  // Ein Wert aus dem Satz, zu dem der Nutzer eine schwächere Antwort gewählt hat: bleibt sichtbar
  for (const u of cov.unmet ?? []) if (said.some(f => CHOSE[u.unit].test(f)) && !out.some(x => sameValue(x.what, u.text)) && !out.some(x => !x.chosen && /^(?:Motorausgang|Steuersignale)/.test(x.what))) out.push({ what: u.text, how: '', chosen: true })
  const mod = /tmc\s?-?22\d\d|a4988|drv8825/i.exec(`${plan.req.summary} ${fns.filter(f => f.kind === 'stepper').map(f => f.name ?? '').join(' ')}`)?.[0].toUpperCase().replace(/[\s-]/g, ''), got = plan.req.stepperType
  if (mod && got && n(plan, /^stepper/) && (mod.startsWith('TMC') ? 'TMC2209' : mod) !== got) out.push({ what: `Treibermodul ${mod} gewünscht, geplant ${got}`, how: `requirements stepperType ${mod.startsWith('TMC') ? 'TMC2209' : mod}`, ...(said.some(f => /^(?:exit\.stepper|stepperType)/.test(f)) ? { chosen: true as const } : {}) })
  // „Sensor" sagt nichts mehr, wenn der Fühler schon beim Namen genannt ist
  const named = out.filter(g => !/^Sensor \(/.test(g.what))
  return (named.some(g => /fühler|eingang|eingänge|analog|NTC/i.test(g.what)) ? named : out).slice(0, 12)
}
/** Antworten, mit denen der Nutzer selbst über einen genannten Strom oder eine genannte Spannung entschieden hat */
export const CHOSE = { A: /^(?:exit\.(?:motor|last|schiene|eingang)|loadCurrent|motorCurrent|railCurrent|counts\.|drohne\.motor|aendern)/, V: /^(?:exit\.|power|cells|motorVoltage|aendern)/ }
/** Zahl mit Einheit am Anfang eines Punktes („15A (gebaut …)", „15 A je Lastausgang") */
const lead = (s: string) => { const m = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(A|V)(?![a-zäöü])/i.exec(s); return m ? `${Number(m[1].replace(',', '.'))} ${m[2].toUpperCase()}` : s }
export const sameValue = (a: string, b: string): boolean => lead(a) === lead(b)
/** Forderung ohne Liste: Bitte an den Assistenten */
export const fnsText = (given: boolean, gaps: readonly Gap[]): string => (given ? '' : 'functions fehlt: Den Wunsch selbst in Funktionen zerlegen (jede Last, jeder Motor, Sensor, Eingang, Anschluss, jede Versorgung mit kind, name, count, volts, amps) und plan_design damit noch einmal aufrufen; BoardLab übernimmt Zahl, Spannung und Strom daraus und prüft den Plan dagegen. ')
  + (gaps.length ? `Hauptfunktion fehlt oder ist zu klein (main_missing): ${gaps.map(g => g.what).join('; ')}. Erst ergänzen, soweit how einen Weg nennt; was nicht geht, dem Nutzer vor dem Bau klar sagen – so gebaut heißt das Urteil „nicht fertig". ` : '')
export const noFirmware = (r: Requirements): string => `Ohne Programmieren gewünscht: ${controllerShort(r.mcu)} tut ohne eigene Firmware nichts`
