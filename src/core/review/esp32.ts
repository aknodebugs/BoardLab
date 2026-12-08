// ESP32-Pinregeln: Strapping-Pins, Flash-/PSRAM-Pins, reine Eingänge, ADC2 und WLAN, USB-Pins, Pegel über 3,6 V.
// Pin-Namen kommen aus dem Schaltplan; ohne Schaltplan gelten die Pad-Tabellen der gängigen Module.
// Quellen: Espressif-Datenblätter ESP32 (v4.x, Kap. 2.4 „Strapping Pins"), ESP32-S3 (Kap. 3), ESP32-C3 (Kap. 3),
// ESP32-C6, ESP32-S2 sowie die Moduldatenblätter (ESP32-WROOM-32E, ESP32-S3-WROOM-1, ESP32-C3-WROOM-02).
import type { Board, Footprint, Vec2 } from '../model'
import type { Finding } from '../checks'
import { parseOhm } from '../circuit/build'
import { unitPins } from '../schematic/schematic'
import type { NetVoltage } from './voltages'

export type EspChip = 'esp32' | 'esp32s3' | 'esp32s2' | 'esp32c3' | 'esp32c6'
export interface EspFinding extends Finding { rule: string; source: string }

/** Chipfamilie aus Wert oder Footprint; undefined = kein ESP32. */
export function espChip(f: Footprint): EspChip | undefined {
  const t = `${f.value} ${f.lib} ${f.props.LibRef ?? ''}`.toUpperCase()
  if (!/ESP32/.test(t)) return undefined
  if (/ESP32-?S3/.test(t)) return 'esp32s3'
  if (/ESP32-?S2/.test(t)) return 'esp32s2'
  if (/ESP32-?C3|ESP8685/.test(t)) return 'esp32c3'
  if (/ESP32-?C6/.test(t)) return 'esp32c6'
  if (/ESP32-?(H2|P4|C2|C5)/.test(t)) return undefined
  return 'esp32'
}

// Pad-Nummer → Pinname der Module (aus den KiCad-Symbolen, identisch zum Moduldatenblatt)
const WROOM32 = 'GND VDD EN SENSOR_VP SENSOR_VN IO34 IO35 IO32 IO33 IO25 IO26 IO27 IO14 IO12 GND IO13 SD2 SD3 CMD CLK SD0 SD1 IO15 IO2 IO0 IO4 IO16 IO17 IO5 IO18 IO19 NC IO21 RXD0 TXD0 IO22 IO23 GND GND'.split(' ')
const S3WROOM1 = 'GND 3V3 EN IO4 IO5 IO6 IO7 IO15 IO16 IO17 IO18 IO8 IO19 IO20 IO3 IO46 IO9 IO10 IO11 IO12 IO13 IO14 IO21 IO47 IO48 IO45 IO0 IO35 IO36 IO37 IO38 IO39 IO40 IO41 IO42 RXD0 TXD0 IO2 IO1 GND GND'.split(' ')
const C3WROOM02 = '3V3 EN IO4 IO5 IO6 IO7 IO8 IO9 GND IO10 IO20 IO21 IO18 IO19 IO3 IO2 IO1 IO0 GND'.split(' ')
function moduleTable(f: Footprint): string[] | undefined {
  const t = `${f.value} ${f.lib}`.toUpperCase()
  if (/ESP32-WROOM-32|ESP32-WROVER(?!-?S)/.test(t)) return WROOM32
  if (/ESP32-S3-WROOM-1/.test(t)) return S3WROOM1
  if (/ESP32-C3-WROOM-02/.test(t)) return C3WROOM02
  return undefined
}

/** Pinname → GPIO-Nummer (oder Sonderrolle). */
export function gpioOf(name: string, chip: EspChip): number | 'EN' | 'FLASH' | undefined {
  const n = name.toUpperCase().replace(/~\{|\}|\s/g, '')
  if (/^(EN|CHIP_PU|CHIP_EN|RST|RESET)$/.test(n)) return 'EN'
  if (/^(SD[0-3]|CMD|CLK|SHD\/SD2|SWP\/SD3|SCS\/CMD|SCK\/CLK|SDO\/SD0|SDI\/SD1|SPI\w*)$/.test(n)) return 'FLASH'
  if (n === 'SENSOR_VP') return 36
  if (n === 'SENSOR_VN') return 39
  const io = n.match(/(?:^|\/)(?:GPIO|IO)0*(\d+)/); if (io) return +io[1]
  if (/^U?0?RXD0?$|^RXD0\/|^RX$/.test(n)) return chip === 'esp32' ? 3 : chip === 'esp32c3' ? 20 : chip === 'esp32c6' ? 17 : 44
  if (/^U?0?TXD0?$|^TXD0\/|^TX$/.test(n)) return chip === 'esp32' ? 1 : chip === 'esp32c3' ? 21 : chip === 'esp32c6' ? 16 : 43
  if (/^USB_?D-$|^D-$/.test(n)) return chip === 'esp32c3' ? 18 : chip === 'esp32c6' ? 12 : 19
  if (/^USB_?D\+$|^D\+$/.test(n)) return chip === 'esp32c3' ? 19 : chip === 'esp32c6' ? 13 : 20
  return undefined
}

interface ChipRules {
  name: string
  /** Strapping-Pins: Pegel beim Einschalten; bad = was nicht passieren darf */
  strap: Record<number, { need: 'low' | 'high' | 'any'; why: string; pullupBad?: boolean; pulldownBad?: boolean }>
  flash: number[]
  inputOnly: number[]
  adc2: number[]
  usb?: [number, number]
  uart: [number, number]
  src: string
}
const RULES: Record<EspChip, ChipRules> = {
  esp32: {
    name: 'ESP32',
    strap: {
      0: { need: 'high', why: 'GPIO0 low beim Start = Download-Modus (Programmieren). Taster nach GND ist üblich, ein fester Pull-down verhindert den normalen Start.', pulldownBad: true },
      2: { need: 'low', why: 'GPIO2 muss zum Programmieren low oder offen sein. Ein Pull-up verhindert den Download-Modus.', pullupBad: true },
      5: { need: 'high', why: 'GPIO5 legt das SDIO-Timing fest; nach GND gezogen ändert es das Startverhalten.', pulldownBad: true },
      12: { need: 'low', why: 'GPIO12 (MTDI) high beim Start schaltet die Flash-Spannung auf 1,8 V – das Modul mit 3,3-V-Flash startet dann nicht (Brownout/Bootschleife). Kein Pull-up, keine Last nach Plus.', pullupBad: true },
      15: { need: 'high', why: 'GPIO15 (MTDO) low beim Start schaltet die Startmeldungen auf UART0 ab und ändert das SDIO-Timing.', pulldownBad: true }
    },
    flash: [6, 7, 8, 9, 10, 11], inputOnly: [34, 35, 36, 37, 38, 39], adc2: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27], uart: [1, 3],
    src: 'Espressif ESP32 Datenblatt, Kap. 2.4 „Strapping Pins" und Tabelle „Pin Overview"; ESP32-WROOM-32E Datenblatt'
  },
  esp32s3: {
    name: 'ESP32-S3',
    strap: {
      0: { need: 'high', why: 'GPIO0 low beim Start = Download-Modus.', pulldownBad: true },
      3: { need: 'any', why: 'GPIO3 wählt die JTAG-Quelle (nur relevant, wenn die eFuse dafür gesetzt ist).' },
      45: { need: 'low', why: 'GPIO45 high beim Start schaltet VDD_SPI auf 1,8 V – Module mit 3,3-V-Flash/PSRAM starten dann nicht.', pullupBad: true },
      46: { need: 'low', why: 'GPIO46 muss für den Download-Modus low sein; ein Pull-up verhindert das Programmieren über UART.', pullupBad: true }
    },
    flash: [26, 27, 28, 29, 30, 31, 32], inputOnly: [], adc2: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20], usb: [19, 20], uart: [43, 44],
    src: 'Espressif ESP32-S3 Datenblatt, Kap. 3.3 „Strapping Pins" und „Pin Overview"; ESP32-S3-WROOM-1 Datenblatt'
  },
  esp32s2: {
    name: 'ESP32-S2',
    strap: {
      0: { need: 'high', why: 'GPIO0 low beim Start = Download-Modus.', pulldownBad: true },
      45: { need: 'low', why: 'GPIO45 high beim Start schaltet VDD_SPI auf 1,8 V.', pullupBad: true },
      46: { need: 'low', why: 'GPIO46 muss für den Download-Modus low sein.', pullupBad: true }
    },
    flash: [26, 27, 28, 29, 30, 31, 32], inputOnly: [46], adc2: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20], usb: [19, 20], uart: [43, 44],
    src: 'Espressif ESP32-S2 Datenblatt, Kap. „Strapping Pins"'
  },
  esp32c3: {
    name: 'ESP32-C3',
    strap: {
      2: { need: 'high', why: 'GPIO2 muss beim Start high sein (SPI-Boot und Download-Modus).', pulldownBad: true },
      8: { need: 'high', why: 'GPIO8 muss für den Download-Modus high sein; eine LED oder ein Pull-down nach GND verhindert das Programmieren.', pulldownBad: true },
      9: { need: 'high', why: 'GPIO9 low beim Start = Download-Modus (BOOT-Taster). Ein fester Pull-down verhindert den normalen Start.', pulldownBad: true }
    },
    flash: [12, 13, 14, 15, 16, 17], inputOnly: [], adc2: [5], usb: [18, 19], uart: [21, 20],
    src: 'Espressif ESP32-C3 Datenblatt, Kap. 3.3 „Strapping Pins"; ESP32-C3-WROOM-02 Datenblatt'
  },
  esp32c6: {
    name: 'ESP32-C6',
    strap: {
      8: { need: 'high', why: 'GPIO8 muss für den Download-Modus high sein.', pulldownBad: true },
      9: { need: 'high', why: 'GPIO9 low beim Start = Download-Modus (BOOT-Taster).', pulldownBad: true },
      15: { need: 'any', why: 'GPIO15 wählt die JTAG-Quelle.' }
    },
    flash: [24, 25, 26, 27, 28, 29, 30], inputOnly: [], adc2: [], usb: [12, 13], uart: [16, 17],
    src: 'Espressif ESP32-C6 Datenblatt, Kap. „Strapping Pins"'
  }
}

/** Nutzbarer ADC-Eingangsbereich je Dämpfung. Quelle: Espressif ESP-IDF v4.4 Programmierhandbuch, Kapitel „ADC",
 *  Tabelle „ADC Attenuation – Measurable input voltage range" je Chip (ESP32: auch „suggested range").
 *  Oberhalb der höchsten Stufe ist die Kennlinie nicht mehr spezifiziert: Der Messwert wird nichtlinear und sättigt. */
const ADC: Partial<Record<EspChip, { pins: number[]; max: number; atten: string; ranges: string }>> = {
  esp32: { pins: [32, 33, 34, 35, 36, 37, 38, 39, 0, 2, 4, 12, 13, 14, 15, 25, 26, 27], max: 2.45, atten: '11 dB', ranges: '0 dB: 100–950 mV, 2,5 dB: 100–1250 mV, 6 dB: 150–1750 mV, 11 dB: 150–2450 mV' },
  esp32s3: { pins: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], max: 3.1, atten: '12 dB', ranges: '0 dB: 0–950 mV, 2,5 dB: 0–1250 mV, 6 dB: 0–1750 mV, 12 dB: 0–3100 mV' },
  esp32c3: { pins: [0, 1, 2, 3, 4, 5], max: 2.5, atten: '12 dB', ranges: '0 dB: 0–750 mV, 2,5 dB: 0–1050 mV, 6 dB: 0–1300 mV, 12 dB: 0–2500 mV' }
}
const ADC_SRC = 'Espressif ESP-IDF v4.4 Programmierhandbuch, „ADC": Tabelle „Measurable input voltage range" je Dämpfung'
/** Eingangsschwellen der GPIOs: VIH min. 0,75 · VDD, VIL max. 0,25 · VDD (Espressif-Datenblätter ESP32/-S3/-C3, „DC Characteristics"). */
const VIH = 0.75, VIL = 0.25

const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const de = (v: number, d = 1) => v.toFixed(d).replace('.', ',')
const fmtOhm = (o: number) => o >= 1e6 ? `${de(o / 1e6, 2)} MΩ` : o >= 1e3 ? `${+(o / 1e3).toFixed(2)} kΩ`.replace(".", ",") : `${de(o, 0)} Ω`

export function esp32Rules(board: Board, volts: Map<number, NetVoltage>): EspFinding[] {
  const out: EspFinding[] = []
  const nets = board.nets
  const onNet = new Map<number, { f: Footprint; num: string }[]>()
  for (const f of board.footprints) for (const p of f.pads) if (p.net) { const l = onNet.get(p.net) ?? []; l.push({ f, num: p.num }); onNet.set(p.net, l) }
  const v = (n: number) => volts.get(n)?.v
  const isGnd = (n: number) => v(n) === 0
  const isPlus = (n: number) => (v(n) ?? 0) > 0
  /** Widerstände am Netz, die zu einem Netz mit test führen */
  const resTo = (n: number, test: (m: number) => boolean) => (onNet.get(n) ?? []).filter(x => prefix(x.f) === 'R' && x.f.pads.some(q => q.net && q.net !== n && test(q.net))).map(x => x.f)
  const partsOn = (n: number, re: RegExp) => (onNet.get(n) ?? []).filter(x => re.test(prefix(x.f))).map(x => x.f)
  /** Netze, die über einen Widerstand mit n verbunden sind (Serienwiderstand) */
  const viaR = (n: number) => (onNet.get(n) ?? []).filter(x => prefix(x.f) === 'R').flatMap(x => x.f.pads.filter(q => q.net && q.net !== n).map(q => q.net))
  const ledLoad = (n: number) => partsOn(n, /^(LED|D)$/).filter(f => /LED/i.test(`${f.value} ${f.lib} ${f.ref}`)).length > 0 || viaR(n).some(m => partsOn(m, /^(LED|D)$/).some(f => /LED/i.test(`${f.value} ${f.lib} ${f.ref}`)))
  const switchToGnd = (n: number) => partsOn(n, /^(SW|S|BTN)$/).some(f => f.pads.some(q => q.net && q.net !== n && isGnd(q.net)))

  for (const f of board.footprints) {
    const chip = espChip(f)
    if (!chip) continue
    const R = RULES[chip]
    const STRAP_SRC = `${R.src}; Eingangsschwellen VIH ≥ 0,75 · VDD, VIL ≤ 0,25 · VDD (Datenblatt, „DC Characteristics")`
    const add = (severity: Finding['severity'], rule: string, title: string, detail: string, at?: Vec2, refs: string[] = [], source = R.src) => out.push({ severity, category: 'Schaltung', rule, title: `${f.ref}: ${title}`, detail, source, refs: [f.ref, ...refs], at: at ?? f.at })
    // Pinnamen: Schaltplan > Modultabelle
    const names = new Map<string, string>()
    for (const s of board.schematic?.symbols.filter(s => s.ref === f.ref) ?? []) { const d = board.schematic!.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) names.set(p.num, p.name) }
    if (!names.size) moduleTable(f)?.forEach((nm, i) => names.set(String(i + 1), nm))
    if (!names.size) { out.push({ severity: 'info', category: 'Schaltung', rule: 'esp32', title: `${f.ref}: ${R.name}-Pinregeln nicht geprüft`, detail: 'Ohne Schaltplan-Pinnamen und ohne bekanntes Modul lässt sich nicht zuordnen, welcher Pad welcher GPIO ist.', source: R.src, refs: [f.ref], at: f.at }); continue }
    let checked = 0
    const supply: number[] = []
    // Versorgung vorab (für Schwellen der Strapping-Pins); ohne Angabe 3,3 V
    const vdd = f.pads.map(p => { const nm = names.get(p.num); return nm && p.net && /^(VDD|3V3|VCC|VDD3P3\w*)$/i.test(nm) ? v(p.net) : undefined }).find(x => x !== undefined && x > 0) ?? 3.3
    const ohm = (r: Footprint) => parseOhm(r.value) ?? 1e9
    for (const pad of f.pads) {
      const nm = names.get(pad.num); if (!nm || !pad.net) continue
      const g = gpioOf(nm, chip), net = pad.net, nn = nets[net] ?? ''
      if (/^(VDD|3V3|VCC|VDD3P3\w*|VDDA\w*)$/i.test(nm)) { supply.push(net); continue }
      if (g === undefined) continue
      checked++
      const vv = v(net)
      if (g === 'FLASH') { add('error', 'esp32-flash', `Flash-Pin ${nm} beschaltet`, `${nm} ist intern mit dem SPI-Flash verbunden und liegt an ${nn}. Jede Beschaltung stört den Flash-Zugriff – das Modul startet nicht. Den Pin offen lassen.`, pad.at); continue }
      if (g === 'EN') {
        const up = resTo(net, isPlus), cap = partsOn(net, /^C$/).filter(c => c.pads.some(q => q.net && q.net !== net && isGnd(q.net)))
        if (!up.length && !(onNet.get(net) ?? []).some(x => x.f !== f && /^U/.test(prefix(x.f)))) add('warn', 'esp32-en', 'EN ohne Pull-up', `Der Enable-Pin (${nn}) braucht 10 kΩ nach 3,3 V – ohne ihn startet der Chip nicht zuverlässig.`, pad.at)
        if (!cap.length) add('warn', 'esp32-en', 'EN ohne Verzögerungskondensator', 'Espressif empfiehlt 1 µF (mind. 0,1 µF) von EN nach GND, damit der Chip erst nach stabiler Versorgung startet.', pad.at)
        continue
      }
      if (vv !== undefined && vv > 3.6) add('error', 'esp32-level', `${nm} an ${de(vv)} V`, `${nn} führt ${de(vv)} V (${volts.get(net)!.how}). Die GPIOs des ${R.name} vertragen höchstens VDD + 0,3 V ≈ 3,6 V – der Pin wird zerstört. Pegelwandler oder Spannungsteiler vorsehen.`, pad.at, volts.get(net)!.refs)
      const st = R.strap[g]
      if (st) {
        const up = resTo(net, isPlus), down = resTo(net, isGnd)
        // Spannung aus einem Teiler zählt nicht als feste Schiene – das sind die Pulls selbst
        const directGnd = isGnd(net), directPlus = isPlus(net) && !/^Teiler /.test(volts.get(net)?.how ?? '')
        // Pull über einen Serienwiderstand ≤ 1 kΩ, z. B. Gate-Vorwiderstand + Ableitwiderstand eines MOSFETs
        const indirect = (test: (m: number) => boolean) => (onNet.get(net) ?? []).filter(x => prefix(x.f) === 'R' && ohm(x.f) <= 1000)
          .flatMap(x => x.f.pads.filter(q => q.net && q.net !== net).flatMap(q => resTo(q.net, test).filter(r => r !== x.f).map(r => ({ via: x.f, r, ohm: ohm(x.f) + ohm(r) }))))
        const upI = up.length || directPlus ? [] : indirect(isPlus), downI = down.length || directGnd ? [] : indirect(isGnd)
        const par = (rs: number[]) => rs.length ? 1 / rs.reduce((s, r) => s + 1 / r, 0) : undefined
        const ru = par([...up.map(ohm), ...upI.map(x => x.ohm)]), rd = par([...down.map(ohm), ...downI.map(x => x.ohm)])
        const pullRefs = [...up, ...down, ...upI.flatMap(x => [x.via, x.r]), ...downI.flatMap(x => [x.via, x.r])].map(r => r.ref)
        if (st.need !== 'any' && !directGnd && !directPlus && ru !== undefined && rd !== undefined && ru < 1e6 && rd < 1e6) {
          // Pull-up und Pull-down zugleich: Pegel beim Reset = Teiler (interne Pulls des Chips vernachlässigt)
          const vup = Math.max(vdd, ...[...up, ...upI.map(x => x.r)].flatMap(r => r.pads.map(q => v(q.net) ?? 0))) , vpin = vup * rd / (ru + rd)
          const lvl = `Pull-up ${fmtOhm(ru)} und Pull-down ${fmtOhm(rd)} ergeben beim Reset etwa ${de(vpin, 2)} V; High gilt ab ${de(VIH * vdd, 2)} V, Low bis ${de(VIL * vdd, 2)} V.`
          const wrong = st.need === 'high' ? vpin <= VIL * vdd : vpin >= VIH * vdd
          const undef = vpin > VIL * vdd && vpin < VIH * vdd
          if (wrong) add('error', 'esp32-strap', `Strapping-Pin ${nm} liest beim Reset ${st.need === 'high' ? 'Low' : 'High'}`, `${st.why} ${lvl} Abhilfe: den Widerstand auf der falschen Seite entfernen oder deutlich hochohmiger machen.`, pad.at, pullRefs, STRAP_SRC)
          else if (undef) add('warn', 'esp32-strap', `Strapping-Pin ${nm} beim Reset undefiniert`, `${st.why} ${lvl} Dazwischen ist der Pegel nicht festgelegt – der Chip startet mal so, mal so. Abhilfe: Verhältnis der Widerstände so wählen, dass der Pin sicher ${st.need === 'high' ? 'über' : 'unter'} der Schwelle liegt.`, pad.at, pullRefs, STRAP_SRC)
        }
        else if (st.pullupBad && !up.length && upI.some(x => x.ohm < 100e3)) add('error', 'esp32-strap', `Strapping-Pin ${nm} über ${upI[0].via.ref} nach Plus gezogen`, `${st.why} ${upI[0].r.ref} (${upI[0].r.value}) zieht über ${upI[0].via.ref} nach Plus – beim Reset wirkt das wie ein Pull-up. Abhilfe: Widerstand an einen anderen GPIO legen oder auf ≥ 100 kΩ erhöhen.`, pad.at, pullRefs)
        else if (st.pulldownBad && !down.length && downI.some(x => x.ohm < 100e3)) add('error', 'esp32-strap', `Strapping-Pin ${nm} über ${downI[0].via.ref} nach Masse gezogen`, `${st.why} ${downI[0].r.ref} (${downI[0].r.value}) zieht über ${downI[0].via.ref} nach GND (z. B. Ableitwiderstand eines MOSFET-Gates) – beim Reset wirkt das wie ein Pull-down. Abhilfe: Last an einen anderen GPIO legen oder den Ableitwiderstand auf ≥ 100 kΩ erhöhen.`, pad.at, pullRefs)
        else if (st.pullupBad && (directPlus || up.some(r => (parseOhm(r.value) ?? 1e9) < 100e3))) add('error', 'esp32-strap', `Strapping-Pin ${nm} nach Plus gezogen`, st.why + (up.length ? ` Pull-up: ${up.map(r => r.ref).join(', ')}.` : ''), pad.at, up.map(r => r.ref))
        else if (st.pulldownBad && (directGnd || down.some(r => (parseOhm(r.value) ?? 1e9) < 100e3))) add('error', 'esp32-strap', `Strapping-Pin ${nm} nach Masse gezogen`, st.why + (down.length ? ` Pull-down: ${down.map(r => r.ref).join(', ')}.` : ''), pad.at, down.map(r => r.ref))
        else if (st.need === 'high' && st.pulldownBad && ledLoad(net)) add('warn', 'esp32-strap', `LED an Strapping-Pin ${nm}`, `${st.why} Eine LED nach GND zieht den Pin beim Start womöglich unter die Schwelle.`, pad.at)
        else if (st.need === 'low' && st.pullupBad && ledLoad(net) && viaR(net).some(isPlus)) add('warn', 'esp32-strap', `LED nach Plus an Strapping-Pin ${nm}`, st.why, pad.at)
        else if (!(g === 0 && switchToGnd(net)) && !(chip === 'esp32c3' && g === 9 && switchToGnd(net)) && (onNet.get(net)?.length ?? 0) > 1) add('info', 'esp32-strap', `${nm} ist ein Strapping-Pin`, `${st.why} Beschaltung so wählen, dass der Pegel beim Einschalten stimmt.`, pad.at)
      }
      // ADC-Fenster: Spannungsteiler an einem ADC-Pin gegen den nutzbaren Bereich der höchsten Dämpfung
      const adc = ADC[chip], nv = volts.get(net)
      if (adc && adc.pins.includes(g) && !st && nv && /^Teiler /.test(nv.how) && vv !== undefined && vv > 0 && vv <= 3.6) {
        const [rt, rb] = (nv.refs ?? []).map(r => board.footprints.find(x => x.ref === r)).map(x => x ? parseOhm(x.value) : undefined)
        if (vv > adc.max) {
          // Vorschlag: unterer Widerstand für Höchstspannung = 90 % der Bereichsgrenze (10 % Reserve für Toleranzen – Richtwert)
          let tip = ''
          if (rt && rb) { const vs = vv * (rt + rb) / rb, target = 0.9 * adc.max; if (vs > target) tip = ` Z. B. ${nv.refs![1]} auf etwa ${fmtOhm(rt * target / (vs - target))} verkleinern (Höchstspannung dann ≈ ${de(target, 2)} V, 10 % Reserve als Richtwert).` }
          add('warn', 'esp32-adc', `${nm}: Teiler liefert bis ${de(vv, 2)} V – ADC-Bereich endet bei ${de(adc.max, 2)} V`, `${nn} wird über ${nv.how} auf bis zu ${de(vv, 2)} V gebracht. Der ${R.name}-ADC misst auch bei höchster Dämpfung (${adc.atten}) nur bis ${de(adc.max, 2)} V; darüber ist die Kennlinie nicht spezifiziert, der Wert wird nichtlinear und sättigt – die obersten Messwerte fehlen.${tip} Bereiche je Dämpfung: ${adc.ranges}.`, pad.at, nv.refs, ADC_SRC)
        } else add('ok', 'esp32-adc', `${nm}: Teiler bis ${de(vv, 2)} V passt in den ADC-Bereich`, `Höchstspannung an ${nn} (${nv.how}) liegt unter ${de(adc.max, 2)} V (Dämpfung ${adc.atten}). Bereiche je Dämpfung: ${adc.ranges}. Für beste Genauigkeit die kleinste Dämpfung wählen, deren Bereich die Höchstspannung noch abdeckt.`, pad.at, nv.refs, ADC_SRC)
      }
      if (R.flash.includes(g)) add('error', 'esp32-flash', `${nm} gehört zum Flash/PSRAM`, `GPIO${g} ist beim ${R.name} für den SPI-Flash bzw. PSRAM reserviert und darf nicht beschaltet werden.`, pad.at)
      if (chip === 'esp32s3' && [35, 36, 37].includes(g) && /R8|R16|R2V|N\d+R\d/i.test(f.value)) add('error', 'esp32-flash', `${nm} vom Octal-PSRAM belegt`, `Beim ${f.value} (Octal-PSRAM) sind GPIO35–37 intern belegt.`, pad.at)
      if (R.inputOnly.includes(g)) {
        if (ledLoad(net) || partsOn(net, /^Q$/).length || viaR(net).some(m => partsOn(m, /^Q$/).length > 0)) add('error', 'esp32-input', `${nm} kann nicht treiben`, `GPIO${g} ist beim ${R.name} ein reiner Eingang – keine LED, kein Transistor, kein Ausgangssignal.`, pad.at)
        else if (switchToGnd(net) && !resTo(net, isPlus).length) add('warn', 'esp32-input', `${nm}: Taster ohne Pull-up`, `GPIO${g} hat keine internen Pull-ups. Am Taster nach GND fehlt ein externer Pull-up (z. B. 10 kΩ nach 3,3 V).`, pad.at)
      }
      if (R.adc2.includes(g) && /ADC|AIN|ANALOG|POT|NTC|SENS|VBAT|BAT_?(SENSE|MON|ADC)|MEAS/i.test(nn)) add('warn', 'esp32-adc2', `${nm} (ADC2) für ${nn}`, `GPIO${g} gehört zu ADC2. Solange WLAN aktiv ist, liefert ADC2 keine Messwerte – für Messungen einen ADC1-Pin nehmen.`, pad.at)
      if (R.usb && R.usb.includes(g) && !/USB|D[+-]|DP|DM/i.test(nn) && (onNet.get(net)?.length ?? 0) > 1) add('info', 'esp32-usb', `${nm} ist der eingebaute USB-Anschluss`, `GPIO${g} ist USB ${g === R.usb[0] ? 'D−' : 'D+'}. Anders verwendet, geht das Programmieren über USB verloren.`, pad.at)
    }
    for (const s of [...new Set(supply)]) {
      const vv = v(s)
      if (vv !== undefined && vv > 3.6) add('error', 'esp32-level', `Versorgung an ${de(vv)} V`, `Der ${R.name} braucht 3,0–3,6 V; ${nets[s]} führt ${de(vv)} V (${volts.get(s)!.how}).`, undefined, volts.get(s)!.refs)
      else if (vv !== undefined && vv > 0 && vv < 3.0) add('warn', 'esp32-level', `Versorgung nur ${de(vv)} V`, `Der ${R.name} braucht mindestens 3,0 V; ${nets[s]} führt ${de(vv)} V.`)
    }
    if (checked) out.push({ severity: 'ok', category: 'Schaltung', rule: 'esp32', title: `${f.ref}: ${R.name}-Pinregeln geprüft`, detail: `${checked} Pins gegen Strapping-, Flash-, Eingangs-, ADC2- und Pegelregeln geprüft.`, source: R.src, refs: [f.ref], at: f.at })
  }
  return out
}
