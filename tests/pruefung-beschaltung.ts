// Beschaltungsfehler aus dem Zusammenspiel mehrerer Pins (review/wiring.ts): je Fehler die richtige Schaltung ohne und die falsche mit
// Meldung, dazu Belegungen für Dateien ohne Pinnamen, Grenzwerte und die Liste der blinden Stellen.  npx tsx tests/pruefung-beschaltung.ts
// Sollwerte: TP4056 I = 1200 V / R; MCP73831 I = 1000 V / R; TPS54331 Uref 0,8 V: 0,8 · (1 + 1,96/10,2) = 0,95 V; INA219 ±320 mV;
// TJA1050 VCC 4,75 … 5,25 V; SN74LVC07A bis 5,5 V; Si2301/Si2302 VGS ±8 V, AO3400/AO3401A und IRLML ±12 V (Datenblätter der Hersteller)
import { designReview, RULE_INFO, REVIEW_BLIND } from '../src/core/review/review'
import { gateLimit } from '../src/core/review/limits'
import { findSeed, pinoutFor } from '../src/core/parts/db'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Pad, TextItem } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type P = [ref: string, value: string, lib: string, pads: string]
/** pads: „Nummer/Name:Netz …"; ohne Netz bleibt der Pad offen */
function build(parts: P[], texts: [string, number, number][] = []): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['']
  const net = (n: string) => { if (!n) return 0; const i = b.nets.indexOf(n); return i >= 0 ? i : b.nets.push(n) - 1 }
  parts.forEach(([ref, value, lib, pads], k) => {
    const l = pads.split(/ +/).map((t, i): Pad => { const [, num, pin, n] = /^([^/:]+)(?:\/([^:]+))?:(.*)$/.exec(t)!; return { num, ...(pin ? { pin } : {}), type: 'smd', shape: 'rect', at: { x: 5 + 2 * i, y: 3 * k }, local: { x: 2 * i, y: 0 }, rot: 0, size: { x: 0.5, y: 0.5 }, layers: ['F.Cu'], net: net(n) } as unknown as Pad })
    b.footprints.push({ ref, value, lib, at: { x: 5, y: 3 * k }, rot: 0, side: 'top', pads: l, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false } as unknown as (typeof b.footprints)[0])
  })
  b.texts = texts.map(([text, x, y]) => ({ layer: 'F.SilkS', text, at: { x, y }, rot: 0, size: 1, thickness: 0.15, mirror: false }) as TextItem)
  return b
}
const list = (b: Board) => designReview(b).map(f => `${f.severity}:${f.rule}:${f.title}`)
const review = (p: P[]) => list(build(p)), hit = (l: string[], re: RegExp) => l.some(x => re.test(x))

console.log('Fehler und richtige Schaltung')
const esp = (x: string, en = 'EN', v = '+3V3'): P => ['U1', 'ESP32-WROOM-32E', 'RF_Module:ESP32-WROOM-32E', `1/GND:GND 2/3V3:${v} 3/EN:${en} 25/IO0:IO0 35/TXD0:TXD 34/RXD0:RXD ${x} 39/GND:GND`]
const base: P[] = [['C1', '100nF', 'C:C_0603', '1:+3V3 2:GND'], ['C2', '10uF', 'C:C_0805', '1:+3V3 2:GND'], ['R1', '10k', 'R:R_0603', '1:EN 2:+3V3'], ['C3', '1uF', 'C:C_0603', '1:EN 2:GND'], ['J9', 'Conn', 'Connector:Conn_01x04', '1:+3V3 2:GND 3:+5V 4:IO0'], ['C4', '10uF', 'C:C_0805', '1:+5V 2:GND']]
const R = (r: string, v: string, a: string, b: string): P => [r, v, 'R:R_0603', `1:${a} 2:${b}`], C = (r: string, v: string, a: string, b: string): P => [r, v, 'C:C_0805', `1:${a} 2:${b}`]
const pair = (id: string, re: RegExp, good: P[], bad: P[]) => ok(!hit(review(good), re) && hit(review(bad), re), id)
const chg = (r: string): P[] => [['U2', 'TP4056', 'SOP-8', '1/TEMP:GND 2/PROG:PROG 3/GND:GND 4/VCC:+5V 5/BAT:VBAT 6/STDBY: 7/CHRG: 8/CE:+5V'], R('R5', r, 'PROG', 'GND'), C('C5', '10uF', 'VBAT', 'GND'), ['J2', 'JST Akku', 'JST_PH', '1:VBAT 2:GND'], ...base]
const mcp = (r: string): P[] => [['U2', 'MCP73831T-2ACI/OT', 'SOT-23-5', '1:ST 2:GND 3:VBAT 4:+5V 5:PROG'], R('R5', r, 'PROG', 'GND'), C('C5', '10uF', 'VBAT', 'GND'), ['J2', 'JST Akku', 'JST_PH', '1:VBAT 2:GND'], ...base]
pair('Ladewiderstand TP4056 200 Ω', /error:charge-current:R5: Ladestrom 6000/, chg('1.2k'), chg('200'))
pair('Ladewiderstand MCP73831 200 Ω (ohne Pinnamen)', /error:charge-current:R5: Ladestrom 5000/, mcp('2k'), mcp('200'))
const ser = (k: string, a: string): P[] => [['J1', 'Klemme', 'TerminalBlock', '1:VIN_RAW 2:GND'], ['D1', 'SS34', 'Diode_SMD:D_SMA', `1/K:${k} 2/A:${a}`], ['U2', 'AMS1117-3.3', 'SOT-223', '1/GND:GND 2/VO:+3V3 3/VI:VIN'], C('C5', '10uF 50V', 'VIN', 'GND'), ...base]
pair('Seriendiode verdreht', /error:series-diode:D1/, ser('VIN', 'VIN_RAW'), ser('VIN_RAW', 'VIN'))
const pf = (s: string, d: string): P[] => [['J1', 'Klemme', 'TerminalBlock', '1:VIN_RAW 2:GND'], ['Q1', 'AO3401', 'SOT-23', `1/G:G1 2/S:${s} 3/D:${d}`], R('R5', '100k', 'G1', 'VIN_RAW'), ['Q2', '2N7002', 'SOT-23', '1/G:IO4 2/S:GND 3/D:G1'], R('R6', '100k', 'IO4', 'GND'), ['J2', 'Last', 'TerminalBlock', '1:LOAD 2:GND'], esp('26/IO4:IO4'), ...base]
pair('P-FET Drain/Source vertauscht', /warn:fet-direction:Q1/, pf('VIN_RAW', 'LOAD'), pf('LOAD', 'VIN_RAW'))
const led = (r: string): P[] => [esp('26/IO4:IO4'), R('R5', r, 'IO4', 'LEDA'), ['D1', 'LED rot', 'LED_SMD:LED_0603', '1/K:GND 2/A:LEDA'], ...base]
pair('LED am Controller mit 0 Ω', /led-resistor:D1: LED ohne/, led('1k'), led('0'))
const i2c = (a: string, b: string): P[] => [esp('33/IO21:I2C_SDA 36/IO22:I2C_SCL'), ['U2', 'BME280', 'LGA-8', `1/GND:GND 2/CSB:+3V3 3/SDI:${a} 4/SCK:${b} 5/SDO:GND 6/VDDIO:+3V3 7/GND:GND 8/VDD:+3V3`], ['U3', 'AT24C256', 'SOIC-8', `1/A0:GND 2/A1:GND 3/A2:GND 4/GND:GND 5/SDA:${a} 6/SCL:${b} 7/WP:GND 8/VCC:+3V3`], R('R5', '4.7k', 'I2C_SDA', '+3V3'), R('R6', '4.7k', 'I2C_SCL', '+3V3'), ...base]
pair('I²C SDA/SCL gekreuzt', /error:bus-crossed:U3: SDA und SCL/, i2c('I2C_SDA', 'I2C_SCL'), i2c('I2C_SCL', 'I2C_SDA'))
const spi = (a: string, b: string): P[] => [esp('37/IO23:SPI_MOSI 31/IO19:SPI_MISO 30/IO18:SPI_SCK 29/IO5:CS'), ['U2', 'W25Q64JVSSIQ', 'SOIC-8', `1/CS:CS 2/DO:${b} 3/WP:+3V3 4/GND:GND 5/DI:${a} 6/CLK:SPI_SCK 7/HOLD:+3V3 8/VCC:+3V3`], R('R5', '10k', 'CS', '+3V3'), ...base]
pair('SPI MOSI/MISO gekreuzt', /error:bus-crossed:U2: DO und DI/, spi('SPI_MOSI', 'SPI_MISO'), spi('SPI_MISO', 'SPI_MOSI'))
const bat = (a: string, b: string): P[] => [...chg('1.2k').filter(x => x[0] !== 'J2'), ['J2', 'S2B-PH-K-S', 'JST_PH', `1/BAT+:${a} 2/BAT-:${b}`]]
pair('Akkustecker gegen Beschriftung', /error:connector-polarity:J2/, bat('VBAT', 'GND'), bat('GND', 'VBAT'))
const bjt = (r: string): P[] => [esp('26/IO4:IO4'), R('R5', r, 'IO4', 'B1'), ['Q1', 'MMBT3904', 'SOT-23', '1/B:B1 2/E:GND 3/C:LAST'], ['J2', 'Last', 'TerminalBlock', '1:+5V 2:LAST'], ...base]
pair('Basiswiderstand 22 Ω', /base-resistor:R5/, bjt('1k'), bjt('22'))
const reg = (i: string, o: string): P[] => [['U2', 'AMS1117-3.3', 'SOT-223', `1/GND:GND 2/VO:${o} 3/VI:${i}`], esp(''), ...base]
pair('Regler Ein-/Ausgang vertauscht', /error:reg-headroom/, reg('+5V', '+3V3'), reg('+3V3', '+5V'))
const ledq = (r: string): P[] => [esp('26/IO4:IO4'), ['Q1', '2N7002', 'SOT-23', '1/G:IO4 2/S:GND 3/D:K1'], R('R7', '100k', 'IO4', 'GND'), ['D1', 'LED rot', 'LED_SMD:LED_0603', '1/K:K1 2/A:LEDA'], R('R5', r, 'LEDA', '+12V'), ['J3', 'Netzteil', 'TerminalBlock', '1:+12V 2:GND'], ...base]
pair('LED über Transistor, 100 Ω an 12 V', /led-resistor:D1: etwa 100 mA/, ledq('2.2k'), ledq('100'))
const c3 = (r: boolean): P[] => [['U1', 'ESP32-C3-WROOM-02', 'ESP32-C3-WROOM-02', '1/3V3:+3V3 2/EN:EN 3/IO4: 4/IO5: 5/IO6: 6/IO7: 7/IO8:IO8 8/IO9:IO9 9/GND:GND 10/IO10: 11/RXD:RXD 12/TXD:TXD'], ...(r ? [R('R5', '10k', 'IO8', '+3V3')] : []), R('R6', '10k', 'IO9', '+3V3'), ['J4', 'Boot', 'Conn', '1:IO8 2:IO9 3:GND'], ...base]
pair('ESP32-C3 GPIO8 ohne Pull-up', /info:esp32-strap:U1: IO8 ohne Pull-up/, c3(true), c3(false))
// Ohne Pinnamen gilt die Anschlusstabelle des Moduls: IO8 ist Pad 22, nicht das Pad davor oder dahinter
const c6 = (pad: number): P[] => [['U1', 'ESP32-C6-MINI-1-N4', 'RF_Module:ESP32-C6-MINI-1', `1:GND 2:GND 3:+3V3 8:EN 11:GND 14:GND 21: 22:${pad === 22 ? 'S8' : ''} 23:${pad === 23 ? 'S8' : 'BOOT'} 30:RXD 31:TXD`], R('R5', '10k', 'S8', '+3V3'), R('R6', '10k', 'BOOT', '+3V3'), ['J4', 'Boot', 'Conn', '1:S8 2:BOOT 3:GND'], ...base]
pair('ESP32-C6-MINI-1 ohne Pinnamen: Pull-up an Pad 22 zählt für IO8', /info:esp32-strap:U1: IO8 ohne Pull-up/, c6(22), c6(23))
const en5 = (v: string): P[] => [esp(''), ...base.filter(x => x[0] !== 'R1'), R('R1', '10k', 'EN', v)]
pair('EN eines ESP32 an 5 V gezogen', /pull-level:R1/, en5('+3V3'), en5('+5V'))
const am = (v: string): P[] => [['J1', 'Klemme', 'TerminalBlock', `1:${v} 2:GND`], ['U2', 'AMS1117-3.3', 'SOT-223', `1/GND:GND 2/VO:+3V3 3/VI:${v}`], C('C5', '10uF 50V', v, 'GND'), ...base]
const ur = (a: string, b: string): P[] => [esp(''), ['U2', 'CH340C', 'SOP-16', `1/GND:GND 2/TXD:${a} 3/RXD:${b} 4/V3:+3V3 5/UD+:DP 6/UD-:DM 16/VCC:+3V3`], ['J1', 'USB', 'USB_Micro', '1/VBUS:+5V 2/D-:DM 3/D+:DP 5/GND:GND'], ...base]
pair('UART: TXD an TXD', /error:bus-crossed:U2 und U1: serielle/, ur('RXD', 'TXD'), ur('TXD', 'RXD'))
const ads = (adr: string): P[] => [esp('33/IO21:I2C_SDA 36/IO22:I2C_SCL'), ...(['GND', adr].map((a, i): P => [`U${i + 2}`, 'ADS1115IDGSR', 'VSSOP-10', `1/ADDR:${a} 2/ALERT: 3/GND:GND 4/AIN0:A${i}0 5/AIN1: 6/AIN2: 7/AIN3: 8/VDD:+3V3 9/SDA:I2C_SDA 10/SCL:I2C_SCL`])), ['J5', 'Conn', 'Conn', '1:A00 2:A10'], R('R5', '4.7k', 'I2C_SDA', '+3V3'), R('R6', '4.7k', 'I2C_SCL', '+3V3'), ...base]
pair('zwei gleiche I²C-Adressen', /i2c-address:U2 und U3/, ads('+3V3'), ads('GND'))
const buck = (rt: string, rb: string, bst = 'SW'): P[] => [['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], ['U2', 'TPS54331DR', 'SOIC-8', '1/BOOT:BST 2/VIN:+12V 3/EN: 4/SS:SS 5/VSENSE:FB 6/COMP:CMP 7/GND:GND 8/PH:SW'], C('C6', '100nF', 'BST', bst), ['L1', '10uH', 'L', '1:SW 2:+5V'], ['D1', 'SS34', 'Diode_SMD:D_SMA', '1/K:SW 2/A:GND'], R('R5', rt, '+5V', 'FB'), R('R6', rb, 'FB', 'GND'), C('C7', '10uF 50V', '+12V', 'GND'), C('C8', '10nF', 'SS', 'GND'), C('C9', '1nF', 'CMP', 'GND'), ...base]
pair('Rückkopplungsteiler vertauscht', /reg-type:U2.*0,95 V/, buck('10.2k', '1.96k'), buck('1.96k', '10.2k'))
pair('Bootstrap-Kondensator an Masse', /error:boot-cap:C6/, buck('10.2k', '1.96k'), buck('10.2k', '1.96k', 'GND'))
const el = (a: string, b: string): P[] => [['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], ['C7', '100uF 25V', 'Capacitor_SMD:CP_Elec_6.3x7.7', `1/+:${a} 2/-:${b}`], ...am('+12V').slice(1)]
pair('Elko verpolt', /error:cap-polarity:C7/, el('+12V', 'GND'), el('GND', '+12V'))
const rel = (v: string): P[] => [esp('26/IO4:IO4'), ['K1', v, 'Relay_THT:SRD', '1/COM:X1 2/COIL1:+5V 3/NO:X2 4/NC: 5/COIL2:COIL'], ['Q1', 'MMBT3904', 'SOT-23', '1/B:B1 2/E:GND 3/C:COIL'], R('R5', '1k', 'IO4', 'B1'), ['D1', '1N4148W', 'Diode_SMD:D_SOD-123', '1/K:+5V 2/A:COIL'], ['J2', 'Last', 'TerminalBlock', '1:X1 2:X2'], ...base]
pair('12-V-Relais an 5 V', /relay-coil:K1/, rel('SRD-05VDC-SL-C'), rel('SRD-12VDC-SL-C'))
const enlow: P[] = [esp(''), ...base.filter(x => x[0] !== 'R1'), R('R1', '10k', 'EN', 'GND')]
pair('EN des ESP32 nach Masse gezogen', /esp32-en:U1/, en5('+3V3'), enlow)
const pull = (v: string): P[] => i2c('I2C_SDA', 'I2C_SCL').map((x): P => /^R[56]$/.test(x[0]) ? [x[0], x[1], x[2], x[3].replace('+3V3', v)] : x)
pair('I²C-Pull-ups an 5 V bei 3,3-V-Teilen', /pull-level:R5, R6/, pull('+3V3'), pull('+5V'))
const enr = (e: string): P[] => [['U2', 'AP2112K-3.3', 'SOT-23-5', `1/VIN:+5V 2/GND:GND 3/EN:${e} 4/NC: 5/VOUT:+3V3`], esp(''), ...base]
pair('EN des Reglers offen', /warn:enable-open:U2/, enr('+5V'), enr(''))
const ina = (v: string): P[] => [esp('33/IO21:I2C_SDA 36/IO22:I2C_SCL'), ['U2', 'INA219AIDR', 'SOIC-8', '1/A1:GND 2/A0:GND 3/SDA:I2C_SDA 4/SCL:I2C_SCL 5/VS:+3V3 6/GND:GND 7/IN-:LOAD 8/IN+:+12V'], ['R9', v, 'R_2512', '1:+12V 2:LOAD'], ['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND 3:LOAD'], R('R5', '4.7k', 'I2C_SDA', '+3V3'), R('R6', '4.7k', 'I2C_SCL', '+3V3'), ...base]
pair('Shunt 100 Ω statt 0,1 Ω', /warn:shunt:R9/, ina('0.1'), ina('100'))
const opt = (a: string, k: string): P[] => [['J1', 'Eingang 24 V', 'TerminalBlock', '1:+24V 2:GND'], R('R9', '4.7k', '+24V', 'OA'), ['U2', 'PC817', 'DIP-4', `1:${a} 2:${k} 3:GND 4:IO4`], R('R8', '10k', 'IO4', '+3V3'), esp('26/IO4:IO4'), ...base]
pair('Optokoppler-LED verpolt', /error:diode-polarity:U2/, opt('OA', 'GND'), opt('GND', 'OA'))
const adc = (r: string): P[] => [esp('6/IO34:ADC'), ['J1', 'Klemme', 'TerminalBlock', '1:+12V 2:GND'], R('R8', '10k', '+12V', 'ADC'), R('R9', r, 'ADC', 'GND'), ...base]
pair('Messteiler 12 V auf 6 V am ADC', /error:esp32-level:U1/, adc('2.2k'), adc('10k'))
const can = (h: string, l: string): P[] => [esp('26/IO4:CTX 27/IO16:CRX'), ['U2', 'SN65HVD230DR', 'SOIC-8', `1/D:CTX 2/GND:GND 3/VCC:+3V3 4/R:CRX 5/Vref: 6/CANL:${l} 7/CANH:${h} 8/Rs:GND`], ['J1', 'CAN', 'TerminalBlock', '1/CANH:CAN_H 2/CANL:CAN_L 3/GND:GND'], R('R9', '120', 'CAN_H', 'CAN_L'), ...base]
pair('CANH/CANL gekreuzt', /error:bus-crossed:U2: CAN-H/, can('CAN_H', 'CAN_L'), can('CAN_L', 'CAN_H'))
const ds = (r: boolean): P[] => [esp('26/IO4:TEMP'), ['U2', 'DS18B20', 'TO-92', '1/GND:GND 2/DQ:TEMP 3/VDD:+3V3'], ...(r ? [R('R9', '4.7k', 'TEMP', '+3V3')] : []), ...base]
pair('DS18B20 ohne Pull-up', /onewire-pullup:U2/, ds(true), ds(false))

console.log('Polung und Gegenproben')
{
  const led = (k: string, a: string) => review([['D1', 'LED', 'x:LED_0603', `1/K:${k} 2/A:${a}`], ['R1', '1k', 'x:R_0603', '1:N1 2:STATUS'], ['J1', 'Stecker', 'x:Conn', '1:STATUS 2:GND']])
  ok(hit(led('N1', 'GND'), /error:diode-polarity:D1/) && !hit(led('GND', 'N1'), /polarity/), 'LED mit der Anode fest an Masse ist verpolt, auch wenn das Signal unbekannt ist')
  const txt = (x: number) => list(build([['J1', 'JST', 'x:JST', '1:VBAT 2:GND'], ['C1', '10uF', 'x:C', '1:VBAT 2:GND']], [['+', x, 1.2]]))
  ok(hit(txt(7), /connector-polarity:J1: Aufdruck/) && !hit(txt(5), /connector-polarity/), 'Aufdruck „+" neben dem Masseanschluss: Warnung')
  // Kondensator und Widerstand in beliebiger Reihenfolge zwischen BOOT und Schaltknoten
  ok(!hit(review([['U1', 'BUCK', 'x:SO-8', '1/BOOT:BST 2/SW:SW 3/GND:GND 4/VIN:+12V'], ['C1', '100nF', 'x:C', '1:BST 2:MID'], ['R1', '2.2', 'x:R', '1:MID 2:SW']]), /boot-cap/), 'Widerstand zwischen Bootstrap-Kondensator und Schaltknoten: keine Meldung')
  // Regler, der noch gar nicht verdrahtet ist
  ok(!hit(review([['U1', 'AP2112K-3.3', 'x:SOT-23-5', '1/VIN: 2/GND: 3/EN: 4/NC: 5/VOUT:']]), /enable-open/), 'Regler ohne jede Verbindung: keine Meldung zum Freigabe-Eingang')
  ok(!hit(review([['U1', 'SN74LVC1G3157', 'x:SOT-23-6', '1/B2:TEIL 2/GND:GND 3/B1:DATA 5/VCC:+3V3 6/S:SEL'], ['R1', '10k', 'x:R', '1:+3V3 2:TEIL'], ['R2', '1k', 'x:R', '1:TEIL 2:GND'], ['LED1', 'WS2812B', 'x:LED', '1/VDD:+5V 2/DOUT: 3/VSS:GND 4/DIN:DATA'], ['C1', '100n', 'x:C', '1:+5V 2:GND']]), /aled-level:0,3/), 'geteiltes Messsignal zählt nicht als Versorgung des Bausteins')
  // Schottky vom Reglerausgang zurück zum Eingang ist keine verdrehte Seriendiode
  ok(!hit(review([['J1', 'Klemme', 'x:Conn', '1:+12V 2:GND'], ['U1', 'LM7805', 'x:TO-220', '1/IN:+12V 2/GND:GND 3/OUT:+5V'], ['D1', '1N4007', 'x:DO-41', '1/K:+12V 2/A:+5V'], ['U2', 'XYZ', 'x:SO-8', '1/VCC:+5V 2/GND:GND 3/A:S']]), /series-diode/), 'Schutzdiode über dem Regler: keine Meldung')
  // Lade-/USB-Umschaltung: Gate an der USB-Schiene, Akku am Drain
  ok(!hit(review([['J1', 'Akku', 'x:Conn', '1:VBAT 2:GND'], ['Q1', 'AO3401', 'x:SOT-23', '1/G:+5V 2/S:VSYS 3/D:VBAT'], ['R1', '100k', 'x:R', '1:+5V 2:GND'], ['U1', 'AP2112K-3.3', 'x:SOT-23-5', '1/VIN:VSYS 2/GND:GND 3/EN:VSYS 4/NC: 5/VOUT:+3V3']]), /fet-direction/), 'Umschaltung zwischen USB und Akku: keine Meldung')
}
console.log('Dateien ohne Pinnamen')
{
  const pins = (v: string, l: string) => pinoutFor(findSeed(v), l)?.pins.join(' ')
  ok(pins('MCP1700T-3302E/TT', 'SOT-23') === 'GND OUT IN' && pins('MCP1700T-3302E/MB', 'SOT-89') === 'GND IN OUT', 'MCP1700: SOT-23 und SOT-89 belegen verschieden')
  ok(pins('TL072CDR', 'SOIC-8_L4.9-W3.9')?.startsWith('OUT1 IN1- IN1+ V-') === true && pins('TL071CDR', 'SOIC-8') === undefined && pins('LM324', 'SOIC-14') === undefined, 'doppelter Operationsverstärker im SO-8, einfacher und vierfacher nicht')
  ok(pins('ULN2003ADR', 'SOIC-16')?.split(' ')[8] === 'COM' && pins('ULN2803ADW', 'SOIC-18')?.split(' ')[9] === 'COM', 'ULN2003 und ULN2803: COM an Pin 9 bzw. 10')
  ok(pins('MCP2562', 'SOIC-8') === undefined && pins('MCP2551-I/SN', 'SOIC-8')?.split(' ')[6] === 'CANH', 'MCP2551 ja, MCP2562 mit VIO nein')
  ok(pins('MMBT3904', 'ONSC-SOT-23-3-318-08_V') === 'B E C' && pins('BSS84', 'TO-236AB') === 'G S D', 'weitere Schreibweisen des SOT-23')
  ok(hit(review([['U1', 'NE555', 'x:SO-8', '1:+5V 2:A 3:B 4:+5V 5:C 6:A 7:D 8:GND'], ['C1', '100n', 'x:C', '1:+5V 2:GND']]), /error:power-pin:U1: GND/), 'NE555 ohne Pinnamen, verkehrt herum: Fehler')
  const un = designReview(build([['U1', 'XYZ123', 'x:SO-8', '1:A 2:B 3:GND 4:+5V'], ['C1', '100n', 'x:C', '1:+5V 2:GND']])).find(f => f.rule === 'review-offen')
  ok(un?.unknown === true && /Belegung ist nicht hinterlegt: U1/.test(un.detail), 'unbekannter Baustein ohne Pinnamen: nicht geprüft mit Grund')
  // Namen des Symbols: OUT statt OUT1, VCC statt V+ und COM statt GND sind keine Widersprüche
  ok(!hit(review([['U1', 'TL072', 'x:SOIC-8', '1/OUT:A 2/-:B 3/+:C 4/V-:GND 5/+:D 6/-:E 7/OUT:F 8/VCC:+12V']]), /error:pinout/) && !hit(review([['U1', 'IR2104', 'x:SOIC-8', '1/VCC:+12V 2/IN:A 3/SD:B 4/COM:GND 5/LO:C 6/VS:D 7/HO:E 8/VB:F']]), /error:pinout/), 'Symbolnamen mit gleicher Bedeutung: keine Meldung')
  ok(hit(review([['U1', 'TL072', 'x:SOIC-8', '1/OUT1:A 2/IN1-:B 3/IN1+:C 4/VCC:+12V 5/IN2+:D 6/IN2-:E 7/OUT2:F 8/GND:GND']]), /error:pinout/), 'Versorgung des Symbols vertauscht: Fehler')
}
console.log('Grenzwerte und Listen')
{
  const d = (v: string) => findSeed(v)!
  ok(d('TJA1050T').vccMin === 4.75 && d('TJA1050T').vccMax === 5.25 && d('TJA1051T').vccMax === 5.5, 'TJA1050 4,75 bis 5,25 V, TJA1051 4,5 bis 5,5 V')
  ok(d('SN74LVC07APWR').vccMax === 5.5 && d('LM358LVIDR').vccMin === 2.7 && d('W25Q128JWSIQ').vccMax === 1.95 && d('MX25U6432F').vccMax === 2, 'LVC07, LM358LV, 1,8-V-Speicher')
  ok(gateLimit('SI2301')?.v === 8 && gateLimit('AO3401A')?.v === 12 && /\(nachgelesen \d{4}/.test(gateLimit('IRLZ44N')!.from), 'Gate-Grenzen mit Fundstelle und Lesetag')
  ok(REVIEW_BLIND.length > 10 && new Set(REVIEW_BLIND.map(x => x.id)).size === REVIEW_BLIND.length && REVIEW_BLIND.every(x => x.text.length > 30), 'Liste der blinden Stellen: eindeutige Kennungen und Sätze')
  ok(['charge-current', 'boot-cap', 'series-diode', 'fet-direction', 'base-resistor', 'bus-crossed', 'i2c-address', 'pull-level', 'onewire-pullup', 'shunt', 'relay-coil', 'connector-polarity', 'enable-open'].every(r => RULE_INFO[r]?.[1]), 'jede neue Regel nennt, was sie womit vergleicht')
}
console.log(failed ? `\n${failed} Fehler` : '\nBeschaltung: alles in Ordnung')
process.exit(failed ? 1 : 0)
