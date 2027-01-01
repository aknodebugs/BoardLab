// ESP32-Pinregeln: Strapping-Pins, Flash-/PSRAM-Pins, reine Eingänge, ADC2 und WLAN, USB-Pins, Pegel über 3,6 V.
// Die Pin-Daten selbst stehen in parts/mcuPins.ts. Pin-Namen kommen aus dem Schaltplan; ohne Schaltplan gelten die Pad-Tabellen der gängigen Module.
// Quellen: Espressif-Datenblätter ESP32 (v4.x, Kap. 2.4 „Strapping Pins"), ESP32-S3 (Kap. 3), ESP32-C3 (Kap. 3),
// ESP32-C6, ESP32-S2, ESP32-H2 (Kap. 3), ESP8684 (ESP32-C2, Kap. 3) sowie die Moduldatenblätter, „Pin Definitions" (ESP32-WROOM-32E,
// ESP32-S3-WROOM-1, ESP32-S3-MINI-1, ESP32-C3-WROOM-02, ESP32-C3-MINI-1, ESP32-C6-WROOM-1).
import { kindPrefix } from '../model'
import type { Board, Footprint, Vec2 } from '../model'
import type { Finding } from '../checks'
import { ohmOf } from '../parts/resolve'
import { mpnOf } from '../export/jlc'
import { espChip, ESP_NO_RULES as NO_RULES, ESP_RULES as RULES, espText, moduleTable, type EspChip } from '../parts/mcuPins'
import { unitPins } from '../schematic/schematic'
import { limitCtx } from './derating'
import { pressedVolts } from './strapping'
import { padRoles, type NetVoltage } from './voltages'

export { espChip, type EspChip }
export interface EspFinding extends Finding { rule: string; source: string }

/** Pinname → GPIO-Nummer (oder Sonderrolle). */
export function gpioOf(name: string, chip: EspChip): number | 'EN' | 'FLASH' | undefined {
  const n = name.toUpperCase().replace(/~\{|\}|\s/g, '')
  if (/^(EN|CHIP_PU|CHIP_EN|RST|RESET)$/.test(n)) return 'EN'
  if (/^(SD[0-3]|CMD|CLK|SHD\/SD2|SWP\/SD3|SCS\/CMD|SCK\/CLK|SDO\/SD0|SDI\/SD1|SPI\w*)$/.test(n)) return 'FLASH'
  const io = n.match(/(?:^|[/(_-])(?:GPIO|IO)0*(\d+)/); if (io) return +io[1]
  const sv = chip === 'esp32' && /^S(?:ENSOR)?_?V([PN])$|^V([PN])$/.exec(n); if (sv) return (sv[1] ?? sv[2]) === 'P' ? 36 : 39
  // UART0 und USB nur, wo der Chip sie hat: „D+" auf einem Board mit klassischem ESP32 gehört zum USB-Seriell-Wandler, nicht zu GPIO20
  const R = RULES[chip]
  if (/^U?0?RXD0?$|^RXD0\/|^RX0?$/.test(n)) return R.uart[1]
  if (/^U?0?TXD0?$|^TXD0\/|^TX0?$/.test(n)) return R.uart[0]
  if (/^(USB_?)?(D-|DM|DN)$/.test(n)) return R.usb?.[0]
  if (/^(USB_?)?(D\+|DP)$/.test(n)) return R.usb?.[1]
  return undefined
}

/** Nutzbarer ADC-Eingangsbereich je Dämpfung. Quelle: Espressif ESP-IDF v4.4 Programmierhandbuch, Kapitel „ADC",
 *  Tabelle „ADC Attenuation – Measurable input voltage range" je Chip (ESP32: auch „suggested range").
 *  Oberhalb der höchsten Stufe ist die Kennlinie nicht mehr spezifiziert: Der Messwert wird nichtlinear und sättigt. */
export const ADC: Partial<Record<EspChip, { pins: number[]; max: number; atten: string; ranges: string }>> = {
  esp32: { pins: [32, 33, 34, 35, 36, 37, 38, 39, 0, 2, 4, 12, 13, 14, 15, 25, 26, 27], max: 2.45, atten: '11 dB', ranges: '0 dB: 100–950 mV, 2,5 dB: 100–1250 mV, 6 dB: 150–1750 mV, 11 dB: 150–2450 mV' },
  esp32s3: { pins: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], max: 3.1, atten: '12 dB', ranges: '0 dB: 0–950 mV, 2,5 dB: 0–1250 mV, 6 dB: 0–1750 mV, 12 dB: 0–3100 mV' },
  esp32c3: { pins: [0, 1, 2, 3, 4, 5], max: 2.5, atten: '12 dB', ranges: '0 dB: 0–750 mV, 2,5 dB: 0–1050 mV, 6 dB: 0–1300 mV, 12 dB: 0–2500 mV' },
  // ESP32-C6 Series Datasheet v1.6, Tab. „ADC Calibration Results"
  esp32c6: { pins: [0, 1, 2, 3, 4, 5, 6], max: 3.3, atten: '12 dB', ranges: '0 dB: 0–1000 mV, 2,5 dB: 0–1300 mV, 6 dB: 0–1900 mV, 12 dB: 0–3300 mV' },
  // Tab. „ADC Calibration Results" der Chip-Datenblätter ESP8684 und ESP32-H2
  esp32c2: { pins: [0, 1, 2, 3, 4], max: 2.8, atten: '12 dB', ranges: '0 dB: 0–950 mV, 12 dB: 0–2800 mV' },
  esp32h2: { pins: [1, 2, 3, 4, 5], max: 3.3, atten: '12 dB', ranges: '0 dB: 0–1000 mV, 2,5 dB: 0–1300 mV, 6 dB: 0–1900 mV, 12 dB: 0–3300 mV' }
}
/** Netznamen von Messleitungen */
const ANALOG = /ADC|AIN|ANALOG|POT|NTC|SENS|VBAT|BAT_?(SENSE|MON|ADC)|MEAS/i
/** Pins anderer Bausteine, die eindeutig Eingänge sind */
const IC_IN = /^(DIN|DI|SDI|MOSI|SCLK|SCK|SER|SRCLK|RCLK|SH_?CP|ST_?CP|DS|N?CS|N?SS|STEP|DIR|HIN|LIN|PWM|TXD|IN\d|[1-8]A)$/
export const ADC_SRC = 'Espressif ESP-IDF v4.4 Programmierhandbuch, „ADC": Tabelle „Measurable input voltage range" je Dämpfung'
/** Eingangsschwellen der GPIOs: VIH min. 0,75 · VDD, VIL max. 0,25 · VDD (Espressif-Datenblätter ESP32/-S3/-C3, „DC Characteristics"). */
const VIH = 0.75, VIL = 0.25

const prefix: (f: Footprint) => string = kindPrefix
const de = (v: number, d = 1) => v.toFixed(d).replace('.', ',')
const fmtOhm = (o: number) => o >= 1e6 ? `${de(o / 1e6, 2)} MΩ` : o >= 1e3 ? `${+(o / 1e3).toFixed(2)} kΩ`.replace(".", ",") : `${de(o, 0)} Ω`

/** USB-Leitung nach dem Namen: 1 = D+, −1 = D−, 0 = keine */
export const usbSign = (name: string): number => { const m = /(?:^|[^A-Z0-9])(?:USB\d?_?)?D(?:ATA)?_?([+-]|[PNM])$/.exec(name.toUpperCase().replace(/[~{}]/g, '')); return !m ? 0 : m[1] === '+' || m[1] === 'P' ? 1 : -1 }

/** Fertige Boards mit eigenem Pull-up an EN */
export const DEVBOARD = /DEV[ _-]?(KIT|MODULE|BOARD)|HUZZAH|HELTEC|TTGO|LILYGO|M5ATOM|ATOM[ _-]?S3|ESP32-?[A-Z]\d[ _-]?ZERO|DEVKITC|NODEMCU|LOLIN|WEMOS|D1[ _-]?MINI|SUPER[ _-]?MINI|XIAO|FEATHER|QT[ _-]?PY|FIREBEETLE|M5STAMP|T-?DISPLAY/i
export function esp32Rules(board: Board, volts: Map<number, NetVoltage>): EspFinding[] {
  const out: EspFinding[] = []
  // Nicht bestückte Teile sind nicht da: weder als Modul noch als Pull-up daran
  const nets = board.nets, fitted = board.footprints.filter(f => !f.dnp), ctx = fitted.some(f => espChip(f)) ? limitCtx(board, { volts }) : undefined
  const onNet = new Map<number, { f: Footprint; num: string }[]>()
  for (const f of fitted) for (const p of f.pads) if (p.net) { const l = onNet.get(p.net) ?? []; l.push({ f, num: p.num }); onNet.set(p.net, l) }
  const v = (n: number) => volts.get(n)?.v
  const isGnd = (n: number) => v(n) === 0
  const isPlus = (n: number) => (v(n) ?? 0) > 0
  /** Widerstände am Netz, die zu einem Netz mit test führen */
  const resTo = (n: number, test: (m: number) => boolean) => (onNet.get(n) ?? []).filter(x => prefix(x.f) === 'R' && x.f.pads.some(q => q.net && q.net !== n && test(q.net))).map(x => x.f)
  const partsOn = (n: number, re: RegExp) => (onNet.get(n) ?? []).filter(x => re.test(prefix(x.f))).map(x => x.f)
  /** Netze, die über einen Widerstand mit n verbunden sind (Serienwiderstand) */
  const viaR = (n: number) => (onNet.get(n) ?? []).filter(x => prefix(x.f) === 'R').flatMap(x => x.f.pads.filter(q => q.net && q.net !== n).map(q => q.net))
  /** LED vom Netz n nach Masse, mit dem Widerstand davor oder dahinter. Gegen Plus geschaltet zieht sie den Pin nicht herunter */
  const ledLoad = (n: number) => [n, ...viaR(n)].some(m => partsOn(m, /^(LED|D)$/).some(f => /LED/i.test(`${f.value} ${f.lib} ${f.ref}`) && f.pads.some(q => q.net && q.net !== m && !(isGnd(m) || (v(m) ?? 0) > 0) && (isGnd(q.net) || viaR(q.net).some(isGnd)))))
  const switchToGnd = (n: number) => partsOn(n, /^(SW|S|BTN)$/).some(f => f.pads.some(q => q.net && q.net !== n && isGnd(q.net)))

  for (const f of fitted) {
    const chip = espChip(f)
    if (!chip) {
      if (NO_RULES.test(espText(f)) && f.pads.length > 10) out.push({ severity: 'info', category: 'Schaltung', rule: 'esp32', title: `${f.ref}: Pinregeln für ${f.value || 'diesen ESP32'} nicht geprüft`, detail: 'Für diese Variante sind keine Regeln zu Strapping-, Flash- und Analogpins hinterlegt. Belegung und Pegel bitte anhand des Datenblatts prüfen.', source: 'Espressif-Datenblatt der Variante, „Strapping Pins"', refs: [f.ref], at: f.at })
      continue
    }
    const R = RULES[chip]
    const STRAP_SRC = `${R.src}; Eingangsschwellen VIH ≥ 0,75 · VDD, VIL ≤ 0,25 · VDD (Datenblatt, „DC Characteristics")`
    const add = (severity: Finding['severity'], rule: string, title: string, detail: string, at?: Vec2, refs: string[] = [], source = R.src) => out.push({ severity, category: 'Schaltung', rule, title: `${f.ref}: ${title}`, detail, source, refs: [f.ref, ...refs], at: at ?? f.at })
    // Pinnamen: Schaltplan > Modultabelle
    const names = new Map<string, string>()
    for (const s of board.schematic?.symbols.filter(s => s.ref === f.ref) ?? []) { const d = board.schematic!.defs[s.def]; if (d) for (const p of unitPins(d, s.unit)) names.set(p.num, p.name) }
    for (const p of f.pads) if (p.pin && !names.get(p.num)) names.set(p.num, p.pin)   // Pinnamen aus der Platinendatei
    if (!names.size) moduleTable(f)?.forEach((nm, i) => names.set(String(i + 1), nm))
    if (!names.size) { out.push({ severity: 'info', category: 'Schaltung', rule: 'esp32', title: `${f.ref}: ${R.name}-Pinregeln nicht geprüft`, detail: 'Ohne Schaltplan-Pinnamen und ohne bekanntes Modul lässt sich nicht zuordnen, welcher Pad welcher GPIO ist.', source: R.src, refs: [f.ref], at: f.at }); continue }
    let checked = 0
    const supply: number[] = []
    // Versorgung vorab (für Schwellen der Strapping-Pins); ohne Angabe 3,3 V
    const vdd = f.pads.map(p => { const nm = names.get(p.num); return nm && p.net && /^(VDD|3V3|VCC|VDD3P3\w*)$/i.test(nm) ? v(p.net) : undefined }).find(x => x !== undefined && x > 0) ?? 3.3
    const ohm = (r: Footprint) => ohmOf(r) ?? 1e9
    /** höchster Pegel an einem GPIO: VDD + 0,3 V (Datenblatt, „DC Characteristics", VIH max.); VDD selbst höchstens 3,6 V */
    const vPin = Math.min(vdd, 3.6) + 0.3
    // Chip ohne Modul: Der Flash sitzt auf der Platine und gehört genau an diese Pins
    const bare = !moduleTable(f) && !/WROOM|WROVER|MINI|PICO|DEV-?KIT|MODU?LE?/.test(espText(f))
    const isFlash = (n: number) => (onNet.get(n) ?? []).some(x => x.f !== f && (/25[QLPRXUHW]\d|FLASH|PSRAM|APS\d{4}|ESP-?PSRAM/i.test(`${x.f.value} ${mpnOf(x.f.props)}`) || /^(N?CS#?|N?CE#?|S?CLK|SCK|S?IO[0-3]|DI|DO|SI|SO|N?WP|N?HOLD)$/i.test((padRoles(board, x.f).get(x.num) ?? '').replace(/[~{}]/g, '').split(/[/(]/)[0])))
    const ownFlash = (n: number) => bare && (isFlash(n) || viaR(n).some(isFlash))
    // EN ganz ohne Leitung: Nur Entwicklungsboards ziehen ihn selbst hoch. Ohne Netze an den übrigen Pins ist nichts zu beurteilen
    const en = f.pads.filter(p => gpioOf(names.get(p.num) ?? '', chip) === 'EN'), alone = (n: number) => !n || (onNet.get(n) ?? []).every(x => x.f === f)
    if (en.length && en.every(p => alone(p.net)) && f.pads.filter(p => p.net).length > 2 && !DEVBOARD.test(espText(f))) add('error', 'esp32-en', 'EN ist nicht angeschlossen', `Der Enable-Pin (Pin ${en[0].num}) darf laut Datenblatt nicht offen bleiben: 10 kΩ nach 3,3 V und 1 µF nach GND, sonst startet der Chip nicht zuverlässig.`, en[0].at)
    for (const pad of f.pads) {
      const nm = names.get(pad.num); if (!nm || !pad.net) continue
      const g = gpioOf(nm, chip), net = pad.net, nn = nets[net] ?? ''
      if (/^(VDD|3V3|VCC|VDD3P3\w*|VDDA\w*)$/i.test(nm)) { supply.push(net); continue }
      if (g === undefined) continue
      checked++
      const vv = v(net)
      if (g === 'FLASH') { if (!ownFlash(net)) add('error', 'esp32-flash', `Flash-Pin ${nm} beschaltet`, `${nm} ist intern mit dem SPI-Flash verbunden und liegt an ${nn}. Jede Beschaltung stört den Flash-Zugriff – das Modul startet nicht. Den Pin offen lassen.`, pad.at); continue }
      // Pegel, auch an EN: Er verträgt nicht mehr als die GPIOs
      if (vv !== undefined && vv > vPin + 1e-6) add('error', 'esp32-level', `${nm} an ${de(vv)} V`, `${nn} führt ${de(vv)} V (${volts.get(net)!.how}). Die GPIOs des ${R.name} vertragen höchstens VDD + 0,3 V = ${de(vPin)} V – der Pin wird zerstört. Pegelwandler oder Spannungsteiler vorsehen.`, pad.at, volts.get(net)!.refs)
      const sw = vv === undefined || vv <= vPin + 1e-6 ? pressedVolts(ctx!, net) : undefined
      if (sw && sw.v > vPin + 1e-6) add(sw.soft ? 'warn' : 'error', 'esp32-level', `${nm} bekommt über ${sw.ref} ${de(sw.v)} V`, `Ist ${sw.ref} geschlossen, liegt ${nn} ${sw.refs.length > 1 ? `über ${sw.refs[1]} ` : ''}an ${nets[sw.from]} (${de(sw.v)} V). Die GPIOs des ${R.name} vertragen höchstens VDD + 0,3 V = ${de(vPin)} V. ${sw.soft ? 'Der Widerstand begrenzt nur den Strom, die Spannung bleibt über der Grenze.' : 'Der Pin wird beim Drücken überlastet.'} Den Taster an 3,3 V legen oder nach Masse schalten lassen.`, pad.at, sw.refs)
      if (g === 'EN') {
        if (alone(net)) continue   // steht schon oben
        // Bekannte Spannung an EN: unter der Schwelle startet der Chip nie, dazwischen unzuverlässig
        if (vv !== undefined && vv < VIH * vdd - 1e-6) { const low = vv <= VIL * vdd, sec = volts.get(net)!; add(low ? 'error' : 'warn', 'esp32-en', `EN liegt ${low ? 'nur' : 'unsicher'} bei ${de(vv, 2)} V`, `${nn} führt ${de(vv, 2)} V (${sec.how}). ${low ? `Unter ${de(VIL * vdd, 2)} V bleibt der ${R.name} dauernd aus, die Platine startet nie.` : `Sicher ein ist der ${R.name} erst ab ${de(VIH * vdd, 2)} V, dazwischen startet er mal, mal nicht.`} EN mit 10 kΩ nach 3,3 V ziehen, ohne Widerstand nach Masse.`, pad.at, sec.refs, STRAP_SRC); continue }
        // Fertige Boards haben Pull-up und Kondensator selbst
        if (DEVBOARD.test(espText(f))) continue
        const up = resTo(net, isPlus), cap = partsOn(net, /^C$/).filter(c => c.pads.some(q => q.net && q.net !== net && isGnd(q.net)))
        const bareEn = !up.length && !(onNet.get(net) ?? []).some(x => x.f !== f && /^U/.test(prefix(x.f)))
        if (bareEn) add('warn', 'esp32-en', `EN ohne Pull-up${cap.length ? '' : ' und ohne Verzögerungskondensator'}`, `Der Enable-Pin (${nn}) braucht 10 kΩ nach 3,3 V${cap.length ? '' : ' und 1 µF nach GND'} – ohne ${cap.length ? 'ihn' : 'beides'} startet der Chip nicht zuverlässig.`, pad.at)
        else if (!cap.length) add('warn', 'esp32-en', 'EN ohne Verzögerungskondensator', 'Espressif empfiehlt 1 µF (mind. 0,1 µF) von EN nach GND, damit der Chip erst nach stabiler Versorgung startet.', pad.at)
        continue
      }
      const st = R.strap[g], bad = st?.mild ? 'info' : 'error'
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
          if (wrong) add(bad, 'esp32-strap', `Strapping-Pin ${nm} liest beim Reset ${st.need === 'high' ? 'Low' : 'High'}`, `${st.why} ${lvl} Abhilfe: den Widerstand auf der falschen Seite entfernen oder deutlich hochohmiger machen.`, pad.at, pullRefs, STRAP_SRC)
          else if (undef) add(st.mild ? 'info' : 'warn', 'esp32-strap', `Strapping-Pin ${nm} beim Reset undefiniert`, `${st.why} ${lvl} Dazwischen ist der Pegel nicht festgelegt – der Chip startet mal so, mal so. Abhilfe: Verhältnis der Widerstände so wählen, dass der Pin sicher ${st.need === 'high' ? 'über' : 'unter'} der Schwelle liegt.`, pad.at, pullRefs, STRAP_SRC)
        }
        else if (st.pullupBad && !up.length && upI.some(x => x.ohm < 100e3)) add(bad, 'esp32-strap', `Strapping-Pin ${nm} über ${upI[0].via.ref} nach Plus gezogen`, `${st.why} ${upI[0].r.ref} (${upI[0].r.value}) zieht über ${upI[0].via.ref} nach Plus – beim Reset wirkt das wie ein Pull-up. Abhilfe: Widerstand an einen anderen GPIO legen oder auf ≥ 100 kΩ erhöhen.`, pad.at, pullRefs)
        else if (st.pulldownBad && !down.length && downI.some(x => x.ohm < 100e3)) add(bad, 'esp32-strap', `Strapping-Pin ${nm} über ${downI[0].via.ref} nach Masse gezogen`, `${st.why} ${downI[0].r.ref} (${downI[0].r.value}) zieht über ${downI[0].via.ref} nach GND (z. B. Ableitwiderstand eines MOSFET-Gates) – beim Reset wirkt das wie ein Pull-down. Abhilfe: Last an einen anderen GPIO legen oder den Ableitwiderstand auf ≥ 100 kΩ erhöhen.`, pad.at, pullRefs)
        else if (st.pullupBad && (directPlus || up.some(r => (ohm(r)) < 100e3))) add(bad, 'esp32-strap', `Strapping-Pin ${nm} nach Plus gezogen`, st.why + (up.length ? ` Pull-up: ${up.map(r => r.ref).join(', ')}.` : ''), pad.at, up.map(r => r.ref))
        else if (st.pulldownBad && (directGnd || down.some(r => (ohm(r)) < 100e3))) add(bad, 'esp32-strap', `Strapping-Pin ${nm} nach Masse gezogen`, st.why + (down.length ? ` Pull-down: ${down.map(r => r.ref).join(', ')}.` : ''), pad.at, down.map(r => r.ref))
        else if (st.need === 'high' && st.pulldownBad && ledLoad(net)) add('warn', 'esp32-strap', `LED an Strapping-Pin ${nm}`, `${st.why} Eine LED nach GND zieht den Pin beim Start womöglich unter die Schwelle.`, pad.at)
        else if (st.need === 'low' && st.pullupBad && ledLoad(net) && viaR(net).some(isPlus)) add('warn', 'esp32-strap', `LED nach Plus an Strapping-Pin ${nm}`, st.why, pad.at)
        // BOOT-Taster am Boot-Pin und ein passender Pull ohne Gegenspieler sind genau die vorgesehene Beschaltung
        else if (st.need === 'high' && rd === undefined && (ru ?? 1e9) <= 100e3 || st.need === 'low' && ru === undefined && (rd ?? 1e9) <= 100e3) { /* in Ordnung */ }
        else if (!(g === (R.strap[9] ? 9 : 0) && switchToGnd(net)) && (onNet.get(net)?.length ?? 0) > 1) add('info', 'esp32-strap', `${nm} ist ein Strapping-Pin`, `${st.why} Beschaltung so wählen, dass der Pegel beim Einschalten stimmt.`, pad.at)
      }
      // ADC-Fenster: Spannungsteiler an einem ADC-Pin gegen den nutzbaren Bereich der höchsten Dämpfung
      const adc = ADC[chip], nv = volts.get(net)
      const measured = nv && (/^Teiler /.test(nv.how) || nv.derived && ANALOG.test(nn))
      if (adc && adc.pins.includes(g) && measured && vv !== undefined && vv > 0 && vv <= vPin) {
        const simple = nv.refs?.length === 2 && /^Teiler [^/]+\/[^/ ]+ an [\d,]+ V(, über \S+)?$/.test(nv.how)
        const [rt, rb] = (simple ? nv.refs! : []).map(r => board.footprints.find(x => x.ref === r)).map(x => x ? ohmOf(x) : undefined)
        if (vv > adc.max) {
          // Vorschlag: unterer Widerstand für Höchstspannung = 90 % der Bereichsgrenze (10 % Reserve für Toleranzen – Richtwert)
          let tip = ''
          if (rt && rb) { const vs = vv * (rt + rb) / rb, target = 0.9 * adc.max; if (vs > target) tip = ` Z. B. ${nv.refs![1]} auf etwa ${fmtOhm(rt * target / (vs - target))} verkleinern (Höchstspannung dann ≈ ${de(target, 2)} V, 10 % Reserve als Richtwert).` }
          add('warn', 'esp32-adc', `${nm}: ${/^Teiler /.test(nv.how) ? 'Teiler liefert' : 'Messleitung führt'} bis ${de(vv, 2)} V – ADC-Bereich endet bei ${de(adc.max, 2)} V`, `${nn} wird über ${nv.how} auf bis zu ${de(vv, 2)} V gebracht. Der ${R.name}-ADC misst auch bei höchster Dämpfung (${adc.atten}) nur bis ${de(adc.max, 2)} V; darüber ist die Kennlinie nicht spezifiziert, der Wert wird nichtlinear und sättigt – die obersten Messwerte fehlen.${tip} Bereiche je Dämpfung: ${adc.ranges}.`, pad.at, nv.refs, ADC_SRC)
        } else add('ok', 'esp32-adc', `${nm}: ${/^Teiler /.test(nv.how) ? 'Teiler' : 'Messleitung'} bis ${de(vv, 2)} V passt in den ADC-Bereich`, `Höchstspannung an ${nn} (${nv.how}) liegt unter ${de(adc.max, 2)} V (Dämpfung ${adc.atten}). Bereiche je Dämpfung: ${adc.ranges}. Für beste Genauigkeit die kleinste Dämpfung wählen, deren Bereich die Höchstspannung noch abdeckt.`, pad.at, nv.refs, ADC_SRC)
      }
      if (R.flash.includes(g) && !ownFlash(net)) add('error', 'esp32-flash', `${nm} gehört zum Flash/PSRAM`, `GPIO${g} ist beim ${R.name} für den SPI-Flash bzw. PSRAM reserviert und darf nicht beschaltet werden.`, pad.at)
      if (chip === 'esp32s3' && [35, 36, 37].includes(g) && /N\d+R(8|16)|WROOM-2|S3-?R(8|16)/i.test(espText(f))) add('error', 'esp32-flash', `${nm} vom Octal-PSRAM belegt`, `Beim ${/N\d+R(8|16)|WROOM-2|R8|R16/i.test(f.value) ? f.value : mpnOf(f.props) || f.value} (Octal-PSRAM) sind GPIO35–37 intern belegt.`, pad.at)
      if (R.inputOnly.includes(g)) {
        if (ledLoad(net) || partsOn(net, /^Q$/).length || viaR(net).some(m => partsOn(m, /^Q$/).length > 0)) add('error', 'esp32-input', `${nm} kann nicht treiben`, `GPIO${g} ist beim ${R.name} ein reiner Eingang – keine LED, kein Transistor, kein Ausgangssignal.`, pad.at)
        else {
          // getriebener Eingang eines anderen Bausteins: Hängt sonst nichts am Netz, das treiben könnte, fehlt der Ausgang
          const ics = (onNet.get(net) ?? []).filter(x => x.f !== f && /^(U|IC)$/.test(prefix(x.f))), roleOf = (x: { f: Footprint; num: string }) => (padRoles(board, x.f).get(x.num) ?? '').replace(/[~{}]/g, '')
          if (ics.length && ics.every(x => IC_IN.test(roleOf(x))) && !partsOn(net, /^(J|P|CN|USB|SW|S|K|D)$/).length && !resTo(net, () => true).length) add('error', 'esp32-input', `${nm} kann nicht treiben`, `GPIO${g} ist beim ${R.name} ein reiner Eingang, hängt aber am Eingang ${roleOf(ics[0])} von ${ics[0].f.ref}. Die Leitung hat keinen Ausgang – einen anderen GPIO nehmen.`, pad.at, [ics[0].f.ref])
        }
        if (switchToGnd(net) && !resTo(net, isPlus).length) add('warn', 'esp32-input', `${nm}: Taster ohne Pull-up`, `GPIO${g} hat keine internen Pull-ups. Am Taster nach GND fehlt ein externer Pull-up (z. B. 10 kΩ nach 3,3 V).`, pad.at)
      }
      if (R.adc2.includes(g) && ANALOG.test(nn)) add('warn', 'esp32-adc2', `${nm} (ADC2) für ${nn}`, `GPIO${g} gehört zu ADC2. Solange WLAN aktiv ist, liefert ADC2 keine Messwerte – für Messungen einen ADC1-Pin nehmen.`, pad.at)
      if (R.usb && R.usb.includes(g) && !/USB|D[+-]|DP|DM/i.test(nn) && (onNet.get(net)?.length ?? 0) > 1) add('info', 'esp32-usb', `${nm} ist der eingebaute USB-Anschluss`, `GPIO${g} ist USB ${g === R.usb[0] ? 'D−' : 'D+'}. Anders verwendet, geht das Programmieren über USB verloren.`, pad.at)
    }
    if (R.usb) {
      const sign = (g: number) => { const p = f.pads.find(x => x.net && names.get(x.num) && gpioOf(names.get(x.num)!, chip) === g); return p ? { p, s: usbSign(nets[p.net]) || usbSign(nets[viaR(p.net)[0]] ?? '') } : undefined }, m = sign(R.usb[0]), q = sign(R.usb[1])
      if (m?.s === 1 && q?.s === -1) add('error', 'esp32-usb', 'USB D+ und D− vertauscht', `GPIO${R.usb[0]} ist D−, liegt aber an ${nets[m.p.net]}; GPIO${R.usb[1]} ist D+ und liegt an ${nets[q.p.net]}. Der Rechner erkennt das Gerät so nicht.`, m.p.at)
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
