// Den passenden Rechenkern zu einem Programm wählen.
import { AvrKern } from './avr'
import type { FwIO, Kern, Programm } from './kern'
import { Firmware } from './runtime'

export function baueKern(p: Programm, io: FwIO): Kern {
  if (typeof p === 'string') return new Firmware(p, io)
  if (p.art === 'avr') return new AvrKern(p, io)
  throw new Error('Für dieses Programm gibt es keinen Rechenkern.')
}
/** Womit das Programm läuft, in Worten für Oberfläche und Bericht */
export const kernName = (p: Programm) => typeof p === 'string' ? 'eingebauter Übersetzer (Quelltext)' : p.art === 'avr' ? 'AVR-Emulation, taktgenau' : 'RP2040-Emulation'
