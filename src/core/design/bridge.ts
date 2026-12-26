// H-Brücke für kräftige 12-V-Motoren (über 2 A, wo DRV8833 und DRV8871 aufhören).
import type { CircuitBlock } from '../schematic/blocks'
import { surgeVolts } from './extras'

const R = 'Resistor_SMD:R_0603_1608Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric'
/**
 * ST VNH5019A-E, DocID15701 Rev 11, gelesen 25.12.2026: Betrieb 5,5–24 V (Kennwerte für 8–21 V), höchstens 41 V, Überspannungsabschaltung
 * 24–30 V – deshalb nur für 12-V-Netze. RDS(on) heiß höchstens 26,5 mΩ oben und 11,5 mΩ unten, Schaltschwelle höchstens 2,1 V (3,3 V genügen),
 * PWM bis 20 kHz am Pin PWM. Beschaltung nach Bild 5: VBAT an VCC, CP offen, EN/DIAG mit 3,3 kΩ hochgezogen, CS über 1 kΩ an Masse (Tab. 1).
 * Dauerstrom gerechnet: 8 A → 1,7 W oben, 0,74 W unten; mit rund 4 cm² Kupfer (Bild 18: 36 K/W, Kopplung 24 K/W) rund 79 K Erwärmung,
 * bei 40 °C also 119 °C (Abschaltung ab 150 °C). LCSC C2653552 (VNH5019ATR-E), 575 Stück am 25.12.2026.
 */
export const VNH5019 = { v: [8, 16], vAbs: 41, amps: 8, rdsHigh: 0.0265, rdsLow: 0.0115, /** Erwärmung bei 8 A (K), siehe oben */ dT: 79 } as const
/** Umgebung (°C) und höchste gerechnete Sperrschicht (°C), mit denen Schalter und Motortreiber gewählt werden: 20 K unter den 150 °C, bei denen sie abschalten oder Schaden nehmen */
export const T_AMBIENT = 40, T_JUNCTION = 130
/** Passt der VNH5019 zu dieser Motorspannung? terminal = über eine Klemme mit TVS */
export const bridgeFits = (lo: number, hi: number, terminal: boolean): boolean => lo >= VNH5019.v[0] - 1e-9 && hi <= VNH5019.v[1] + 1e-9 && (!terminal || surgeVolts(hi) <= VNH5019.vAbs)

export function motorBigBlock(): CircuitBlock {
  const res = (key: string, value: string, lcsc: string, at: [number, number], board: [number, number, number]) => ({ key, symbol: 'Device:R', value, footprint: R, lcsc, at, board })
  return {
    id: 'motor_big', title: 'Motortreiber (VNH5019A, 1 × 8 A, 12 V)', descr: 'H-Brücke für einen kräftigen 12-V-Motor: Richtung über zwei Pins, Drehzahl über PWM, Fehlermeldung.',
    parts: [
      { key: 'U', symbol: 'Driver_Motor:VNH5019A-E', value: 'VNH5019A-E', footprint: 'Package_SO:ST_MultiPowerSO-30', lcsc: 'C2653552', at: [0, 0], board: [0, 0, 0] },
      res('R1', '3k3', 'C22978', [-24, -10], [-13, -3.6, 0]), res('R2', '1k', 'C21190', [-24, 10], [-13, 0, 0]), res('R3', '10k', 'C25804', [-30, 6], [-13, -1.8, 0]),
      { key: 'C1', symbol: 'Device:C', value: '100n/50V', footprint: C6, lcsc: 'C14663', at: [24, -10], board: [-13, 5.4, 0] }
    ],
    nets: [
      { name: 'VMOT', kind: 'power', pins: ['U.VCC', 'U.VBAT', 'C1.1'], descr: 'Motorspannung 8–16 V' },
      { name: 'GND', kind: 'power', pins: ['U.GNDA', 'U.GNDB', 'U.CS_DIS', 'R2.2', 'R3.2', 'C1.2'] },
      { name: '+3V3', kind: 'power', pins: ['R1.1'] },
      { name: 'IN1', kind: 'port', pins: ['U.INA'] }, { name: 'IN2', kind: 'port', pins: ['U.INB'] }, { name: 'PWM', kind: 'port', pins: ['U.PWM', 'R3.1'] },
      { name: 'FAULT', kind: 'port', pins: ['U.EN/DIAGA', 'U.EN/DIAGB', 'R1.2'], descr: 'Freigabe und Fehlermeldung: hochgezogen, bei einem Fehler Low' },
      { name: 'BR_CS', kind: 'local', pins: ['U.CS', 'R2.1'] },
      { name: 'OUT1', kind: 'port', pins: ['U.OUTA'] }, { name: 'OUT2', kind: 'port', pins: ['U.OUTB'] }
    ],
    nc: ['U.CP'],
    notes: [
      `Dauerstrom ${VNH5019.amps} A mit rund 4 cm² Kupfer an den Kühlflächen (gerechnet, 40 °C Umgebung); darüber schaltet der Treiber thermisch ab.`,
      'Drei Kühlflächen, drei Potentiale: VCC, OUTA und OUTB. Nie miteinander und nie mit Masse verbinden.',
      'PWM nur am Pin PWM; INA und INB wählen die Richtung (der Wechsel braucht bis 1,6 ms).',
      'Pufferkondensator nach Datenblatt rund 500 µF je 10 A, dicht an VCC und Masse.'
    ]
  }
}
