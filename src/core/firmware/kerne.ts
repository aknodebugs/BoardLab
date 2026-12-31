// Den passenden Rechenkern zu einem Programm wählen.
import { AvrKern } from './avr'
import type { FwIO, Kern, Programm } from './kern'
import { Firmware } from './runtime'

export function baueKern(p: Programm, io: FwIO): Kern {
  if (typeof p === 'string') return new Firmware(p, io)
  if (p.art === 'avr') return new AvrKern(p, io)
  throw new Error('Für dieses Programm gibt es keinen Rechenkern.')
}
