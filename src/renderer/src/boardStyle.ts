import type { Board } from '@core/model'
import { MASKS, type BoardStyle, type MaskColor } from './three/paint'

/** Farbe des Lötstopplacks und Oberfläche der Platine für die 3D-Ansicht; was die Datei nicht nennt, wird grün und vergoldet gezeigt. */
export const styleOf = (look: Board['look']): BoardStyle => ({ mask: look?.mask && Object.hasOwn(MASKS, look.mask) ? look.mask as MaskColor : 'green', finish: look?.finish === 'hasl' ? 'hasl' : 'enig' })
