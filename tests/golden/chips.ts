// Gegenproben der Prüfung Chip für Chip als reine Schaltungen: je Fehler die richtige Schaltung ohne und die falsche mit Meldung.
// Alle Schaltungen sind für diesen Test erfunden.
import { emptyBoard } from '../../src/core/schematic/toBoard'
import type { Board, Pad } from '../../src/core/model'

export type P = [ref: string, value: string, lib: string, pads: string]
/** pads: „Nummer/Name:Netz …"; ohne Netz bleibt der Pad offen */
export function schaltung(parts: P[]): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['']
  const net = (n: string) => { if (!n) return 0; const i = b.nets.indexOf(n); return i >= 0 ? i : b.nets.push(n) - 1 }
  parts.forEach(([ref, value, lib, pads], k) => {
    const l = pads.trim().split(/ +/).map((t, i): Pad => { const [, num, pin, n] = /^([^/:]+)(?:\/([^:]+))?:(.*)$/.exec(t)!; return { num, ...(pin ? { pin } : {}), type: 'smd', shape: 'rect', at: { x: 5 + 2 * i, y: 3 * k }, local: { x: 2 * i, y: 0 }, rot: 0, size: { x: 0.5, y: 0.5 }, layers: ['F.Cu'], net: net(n) } as unknown as Pad })
    b.footprints.push({ ref, value, lib, at: { x: 5, y: 3 * k }, rot: 0, side: 'top', pads: l, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false } as unknown as Board['footprints'][0])
  })
  return b
}
const R = (ref: string, v: string, a: string, b: string): P => [ref, v, 'Resistor_SMD:R_0603_1608Metric', `1:${a} 2:${b}`], C = (ref: string, v: string, a: string, b = 'GND'): P => [ref, v, 'Capacitor_SMD:C_0603_1608Metric', `1:${a} 2:${b}`]
const SCH = (ref: string, a: string, k: string, v = 'SS14'): P => [ref, v, 'Diode_SMD:D_SMA', `1/K:${k} 2/A:${a}`]
const USB: P = ['J1', 'USB_C_Receptacle', 'Connector_USB:USB_C_Receptacle', 'A4/VBUS:VBUS A5/CC1:CC1 B5/CC2:CC2 A6/D+:USB_DP A7/D-:USB_DN A1/GND:GND'], CC = [R('R81', '5.1k', 'CC1', 'GND'), R('R82', '5.1k', 'CC2', 'GND'), C('C81', '4.7uF', 'VBUS')]
const KL: P = ['J2', 'Netzteil 12V', 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', '1:+12V 2:GND']
const BUCK = (en = '', fb = 'FB'): P => ['U3', 'TPS54331', 'Package_SO:SOIC-8', `1/BOOT:BST 2/VIN:+12V 3/EN:${en} 4/SS:SS 5/VSENSE:${fb} 6/COMP:CP 7/GND:GND 8/PH:SW`]
const BUCKT: P[] = [C('C31', '100nF', 'BST', 'SW'), C('C32', '10uF', '+12V'), ['L1', '10uH', 'Inductor_SMD:L_12x12mm', '1:SW 2:+5V'], C('C33', '47uF', '+5V'), SCH('D31', 'GND', 'SW', 'SS34'), R('R31', '10.5k', '+5V', 'FB'), R('R32', '2k', 'FB', 'GND')]
const LDO = (i: string, o: string): P => ['U4', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', `1/GND:GND 2/VO:${o} 3/VI:${i}`]
const ESD: P = ['U5', 'USBLC6-2SC6', 'Package_TO_SOT_SMD:SOT-23-6', '1/I/O1:USB_DP 2/GND:GND 3/I/O2:USB_DN 4/I/O2:USB_DN 5/VBUS:VBUS 6/I/O1:USB_DP'.replace(/I\/O/g, 'IO')]
const HC = (v: string, nets: string, vcc = '+3V3'): P => ['U1', v, 'Package_SO:SOIC-14', nets.split(' ').map((n, i) => `${i + 1}:${n === '-' ? '' : n}`).join(' ').replace('VCC', vcc)]
const KON = (ref: string, l: string): P => [ref, 'Leiste', 'Connector_PinHeader_2.54mm:PinHeader_1x04', l.split(' ').map((n, i) => `${i + 1}:${n}`).join(' ')]
const MCU5 = (l: string): P => ['U2', 'ESP32-WROOM-32E', 'RF_Module:ESP32-WROOM-32E', `1/GND:GND 2/3V3:+3V3 3/EN:EN ${l}`]
const DRV = (vint: string, vcp: string, slp: string): P => ['U1', 'DRV8833PWP', 'Package_SO:HTSSOP-16', `1/~{SLEEP}:${slp} 2/AOUT1:A1 3/AISEN:GND 4/AOUT2:A2 5/BOUT2:B2 6/BISEN:GND 7/BOUT1:B1 8/~{FAULT}: 9/BIN1:I3 10/BIN2:I4 11/VCP:${vcp} 12/VM:+5V 13/GND:GND 14/VINT:${vint} 15/AIN2:I2 16/AIN1:I1`]
const DRVT: P[] = [KON('J3', '+5V GND A1 A2'), KON('J4', 'I1 I2 I3 I4'), C('C1', '10uF', '+5V')], CH = (v: string, v3: string, tx = 'TX'): P => ['U1', 'CH340C', 'Package_SO:SOIC-16', `1/GND:GND 2/TXD:${tx} 3/RXD:RX 4/V3:${v3} 5/UD+:USB_DP 6/UD-:USB_DN 16/VCC:${v}`]
const FET = (g: string): P => ['Q1', 'AO3400A', 'Package_TO_SOT_SMD:SOT-23', `1/G:${g} 2/S:GND 3/D:LAST`]

export interface Paar { was: string; soll: RegExp; falsch: P[]; richtig: P[] }
export const PAARE: Paar[] = [
  { was: 'zweite Versorgung speist über eine Diode in VBUS', soll: /warn:vbus-backfeed:J1/, falsch: [USB, ...CC, KL, BUCK(), ...BUCKT, SCH('D1', '+5V', 'VBUS')], richtig: [USB, ...CC, KL, BUCK(), ...BUCKT, SCH('D1', 'VBUS', 'VSYS'), SCH('D2', '+5V', 'VSYS')] },
  { was: 'Regler am USB-Eingang wird vom Ausgang rückwärts gespeist', soll: /warn:vbus-backfeed:J1/, falsch: [USB, ...CC, KL, BUCK(), ...BUCKT, LDO('VBUS', 'V33A'), SCH('D1', '+5V', 'V33A')], richtig: [USB, ...CC, KL, BUCK(), ...BUCKT, LDO('VSYS', 'V33A'), SCH('D1', 'VBUS', 'VSYS'), SCH('D2', '+5V', 'VSYS')] },
  { was: 'Pull-up an D+ hebt VBUS über den ESD-Baustein an', soll: /warn:vbus-backfeed:J1/, falsch: [USB, ...CC, ESD, KL, BUCK(), ...BUCKT, R('R1', '1.5k', 'USB_DP', '+5V')], richtig: [USB, ...CC, ESD, R('R1', '1.5k', 'USB_DP', 'VBUS')] },
  { was: 'P-Kanal-MOSFET am USB-Eingang bleibt eingeschaltet', soll: /warn:vbus-backfeed:J1/, falsch: [USB, ...CC, KL, BUCK(), ...BUCKT, SCH('D1', '+5V', 'VSYS'), ['Q1', 'AO3401A', 'Package_TO_SOT_SMD:SOT-23', '1/G:GND 2/S:VSYS 3/D:VBUS']], richtig: [USB, ...CC, KL, BUCK(), ...BUCKT, SCH('D1', '+5V', 'VSYS'), SCH('D2', 'VBUS', 'VSYS')] },
  { was: 'zwei Gatter eines 74HC00 unbenutzt, Eingänge offen', soll: /warn:input-open:U1/, falsch: [HC('74HC00', 'A B Y - - - GND - - - - - - VCC'), KON('J3', 'A B Y GND'), KON('J4', '+3V3 GND GND GND'), C('C1', '100nF', '+3V3')], richtig: [HC('74HC00', 'A B Y GND GND - GND - GND GND - GND GND VCC'), KON('J3', 'A B Y GND'), KON('J4', '+3V3 GND GND GND'), C('C1', '100nF', '+3V3')] },
  { was: 'zweiter Verstärker im LM358 offen', soll: /warn:opamp-open:U1/, falsch: [['U1', 'LM358', 'Package_SO:SOIC-8', '1:O 2:O 3:IN 4:GND 5: 6: 7: 8:+5V'], KON('J3', 'IN O +5V GND'), C('C1', '100nF', '+5V')], richtig: [['U1', 'LM358', 'Package_SO:SOIC-8', '1:O 2:O 3:IN 4:GND 5:GND 6:F 7:F 8:+5V'], KON('J3', 'IN O +5V GND'), C('C1', '100nF', '+5V')] },
  { was: 'Schlafeingang des Motortreibers offen', soll: /warn:control-open:U1/, falsch: [DRV('VI', 'VC', ''), ...DRVT, C('C2', '2.2uF', 'VI'), C('C3', '10nF', 'VC', '+5V')], richtig: [DRV('VI', 'VC', '+5V'), ...DRVT, C('C2', '2.2uF', 'VI'), C('C3', '10nF', 'VC', '+5V')] },
  { was: 'Kondensator an VINT fehlt', soll: /warn:pin-cap:U1\.14/, falsch: [DRV('', 'VC', '+5V'), ...DRVT, C('C3', '10nF', 'VC', '+5V')], richtig: [DRV('VI', 'VC', '+5V'), ...DRVT, C('C2', '2.2uF', 'VI'), C('C3', '10nF', 'VC', '+5V')] },
  { was: 'Ladungspumpen-Kondensator nach Masse statt nach VM', soll: /warn:pin-cap:U1\.11/, falsch: [DRV('VI', 'VC', '+5V'), ...DRVT, C('C2', '2.2uF', 'VI'), C('C3', '10nF', 'VC')], richtig: [DRV('VI', 'VC', '+5V'), ...DRVT, C('C2', '2.2uF', 'VI'), C('C3', '10nF', 'VC', '+5V')] },
  { was: 'VINT mit 100 nF statt 2,2 µF', soll: /warn:pin-cap:U1\.14/, falsch: [DRV('VI', 'VC', '+5V'), ...DRVT, C('C2', '100nF', 'VI'), C('C3', '10nF', 'VC', '+5V')], richtig: [DRV('VI', 'VC', '+5V'), ...DRVT, C('C2', '2.2uF', 'VI'), C('C3', '10nF', 'VC', '+5V')] },
  { was: 'V3 des CH340 an 5 V', soll: /error:pin-cap:U1/, falsch: [USB, ...CC, CH('VBUS', 'VBUS'), KON('J3', 'TX RX GND GND')], richtig: [USB, ...CC, CH('VBUS', 'V3'), C('C1', '100nF', 'V3'), KON('J3', 'TX RX GND GND')] },
  { was: 'EN des TPS54331 an 12 V', soll: /error:pin-max:U3/, falsch: [KL, BUCK('+12V'), ...BUCKT], richtig: [KL, BUCK(''), ...BUCKT] },
  { was: 'Rückführpin des Reglers offen', soll: /error:fb-open:U3/, falsch: [KL, BUCK('', ''), ...BUCKT], richtig: [KL, BUCK(), ...BUCKT] },
  { was: 'oberer Widerstand des Spannungsteilers fehlt', soll: /error:fb-open:U3/, falsch: [KL, BUCK(), ...BUCKT.filter(x => x[0] !== 'R31')], richtig: [KL, BUCK(), ...BUCKT] },
  { was: 'Analogversorgung eines Wandlers offen', soll: /warn:analog-supply:U1/, falsch: [['U1', 'XADC16', 'Package_SO:SOIC-8', '1/VDD:+3V3 2/AVDD: 3/GND:GND 4/SCK:K 5/DO:D 6/AIN:A'], KON('J3', 'K D A GND'), C('C1', '100nF', '+3V3')], richtig: [['U1', 'XADC16', 'Package_SO:SOIC-8', '1/VDD:+3V3 2/AVDD:+3V3 3/GND:GND 4/SCK:K 5/DO:D 6/AIN:A'], KON('J3', 'K D A GND'), C('C1', '100nF', '+3V3')] },
  { was: 'CAN-Treiber an 5 V gibt 5 V an den ESP32', soll: /warn:level-5v:U1/, falsch: [['U1', 'TJA1050T', 'Package_SO:SOIC-8', '1/TXD:T 2/GND:GND 3/VCC:+5V 4/RXD:R 5/VREF: 6/CANL:L 7/CANH:H 8/S:GND'], MCU5('26/IO4:R 27/IO16:T'), C('C1', '100nF', '+5V')], richtig: [['U1', 'TJA1050T', 'Package_SO:SOIC-8', '1/TXD:T 2/GND:GND 3/VCC:+5V 4/RXD:R5 5/VREF: 6/CANL:L 7/CANH:H 8/S:GND'], R('R1', '1.8k', 'R5', 'R'), R('R2', '3.3k', 'R', 'GND'), MCU5('26/IO4:R 27/IO16:T'), C('C1', '100nF', '+5V')] },
  { was: 'I²C-Pull-ups an 5 V und 3,3 V', soll: /warn:i2c-rail:SDA/, falsch: [KON('J3', 'SDA SCL +5V GND'), KON('J4', 'SDA SCL +3V3 GND'), R('R1', '4.7k', 'SDA', '+3V3'), R('R2', '4.7k', 'SCL', '+3V3'), R('R3', '4.7k', 'SDA', '+5V')], richtig: [KON('J3', 'SDA SCL +5V GND'), KON('J4', 'SDA SCL +3V3 GND'), R('R1', '4.7k', 'SDA', '+3V3'), R('R2', '4.7k', 'SCL', '+3V3')] },
  { was: 'SDA an 3,3 V, SCL an 5 V', soll: /warn:i2c-rail:S/, falsch: [KON('J3', 'SDA SCL +5V GND'), KON('J4', 'SDA SCL +3V3 GND'), R('R1', '4.7k', 'SDA', '+3V3'), R('R2', '4.7k', 'SCL', '+5V')], richtig: [KON('J3', 'SDA SCL +5V GND'), KON('J4', 'SDA SCL +3V3 GND'), R('R1', '4.7k', 'SDA', '+5V'), R('R2', '4.7k', 'SCL', '+5V')] },
  { was: 'Gate eines MOSFETs offen', soll: /warn:gate-open:Q1/, falsch: [FET(''), KON('J3', '+5V LAST GND GND')], richtig: [FET('G'), R('R1', '10k', 'G', 'GND'), KON('J3', '+5V LAST G GND')] },
  { was: 'Gate hängt nur an einem Taster', soll: /warn:gate-open:Q1/, falsch: [FET('G'), ['SW1', 'Taster', 'Button_Switch_SMD:SW_SPST', '1:G 2:+5V'], KON('J3', '+5V LAST GND GND')], richtig: [FET('G'), ['SW1', 'Taster', 'Button_Switch_SMD:SW_SPST', '1:G 2:+5V'], R('R1', '10k', 'G', 'GND'), KON('J3', '+5V LAST GND GND')] },
  { was: 'Eingang des Gate-Treibers offen', soll: /warn:input-open:U1/, falsch: [['U1', 'TC4427', 'Package_SO:SOIC-8', '1/NC: 2/INA:A 3/GND:GND 4/INB: 5/OUTB: 6/VDD:+12V 7/OUTA:O 8/NC:'], KON('J3', 'A O +12V GND'), C('C1', '1uF', '+12V')], richtig: [['U1', 'TC4427', 'Package_SO:SOIC-8', '1/NC: 2/INA:A 3/GND:GND 4/INB:GND 5/OUTB: 6/VDD:+12V 7/OUTA:O 8/NC:'], KON('J3', 'A O +12V GND'), C('C1', '1uF', '+12V')] }
]
