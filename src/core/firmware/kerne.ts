// Den passenden Rechenkern zu einem Programm wählen.
import { AvrKern } from './avr'
import type { FwIO, Kern, Programm } from './kern'
import { RpKern } from './rp2040'
import { Firmware } from './runtime'

export function baueKern(p: Programm, io: FwIO): Kern {
  if (typeof p === 'string') return new Firmware(p, io)
  return p.art === 'avr' ? new AvrKern(p, io) : new RpKern(p, io)
}
