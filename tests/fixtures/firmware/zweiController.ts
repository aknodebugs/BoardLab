// Erzeugte Platine mit zwei Controllern: ein Pico-Modul (40 Stifte, 17,78 mm auseinander) mit LEDs an GP5 und GP6, daneben ein ATmega328P mit LED.
import type { Board } from '../../../src/core/model'
import { Bau } from '../../golden/kit'

const PICO = 'GPIO0 GPIO1 GND GPIO2 GPIO3 GPIO4 GPIO5 GND GPIO6 GPIO7 GPIO8 GPIO9 GND GPIO10 GPIO11 GPIO12 GPIO13 GND GPIO14 GPIO15 GPIO16 GPIO17 GND GPIO18 GPIO19 GPIO20 GPIO21 GND GPIO22 RUN GPIO26_ADC0 GPIO27_ADC1 AGND GPIO28_ADC2 ADC_VREF 3V3 3V3_EN GND VSYS VBUS'.split(' ')
const NETZ: Record<number, string> = { 3: 'GND', 7: 'P5', 9: 'P6', 8: 'GND', 38: 'GND', 39: '+5V', 31: 'REGLER' }
export function zweiController(): Board {
  const z = new Bau('Zwei Controller', 110, 70)
  z.put('ST4', 'U1', 25, 35, 'GND +5V P5 P6').put('MCU', 'U2', 75, 35, '- - GND +5V GND +5V - - - - - - LED - - - - +5V - +5V GND - - - - - - - - - - -')
    .put('R=330', 'R1', 60, 10, 'P5 A').put('LED=rot', 'D1', 66, 10, 'GND A').put('R=330', 'R2', 60, 15, 'P6 B').put('LED=gruen', 'D2', 66, 15, 'GND B').put('R=1k', 'R3', 90, 20, 'LED C').put('LED=blau', 'D3', 96, 20, 'GND C').put('R=10k', 'R4', 60, 55, '+5V REGLER').put('R=10k', 'R5', 66, 55, 'REGLER GND').put('KL', 'J1', 95, 58, '+5V GND')
  const f = z.b.footprints[0], muster = f.pads[0]
  Object.assign(f, { value: 'Raspberry Pi Pico', lib: 'Module:RaspberryPi_Pico_Common_THT', pads: PICO.map((name, i) => { const n = NETZ[i + 1]; return { ...muster, num: String(i + 1), shape: 'circle' as const, pin: name, net: n ? Math.max(0, z.b.nets.indexOf(n)) : 0, at: { x: 25 + (i < 20 ? -8.89 : 8.89), y: 35 + ((i < 20 ? i : 39 - i) - 9.5) * 2.54 } } }) })
  return z.fertig()
}
