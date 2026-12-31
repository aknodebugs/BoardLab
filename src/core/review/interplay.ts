// Prüfungen, die ein Zusammenspiel nachrechnen: Ansteuerung bis zum Schalttransistor, Zeiten, Stromgrenze, HF-Weg, Quarz, gleiche Kanäle und die Stellen am
// Kupfer, an denen Schaltung und Lage zusammen entscheiden. Eine Liste, damit review.ts sie mit einer Zeile aufruft und jede einzeln ausfallen darf.
import { bottleneck, NECK_INFO } from '../current/bottleneck'
import { kelvin, KELVIN_INFO } from '../quality/kelvin'
import { SENSOR_INFO, sensorPlace } from '../quality/sensorPlace'
import { CHANNEL_INFO, channels } from './channels'
import { crystalStart, XTAL_INFO } from './crystalStart'
import { DRIVE_INFO, driveRules } from './driveRules'
import { ISO_INFO, isoGap } from './isoGap'
import { PAIR_INFO, pairRules } from './pairRules'
import { RF_INFO, rfPath } from './rfPath'
import { TIMING_INFO, timing } from './timing'
import { TRIP_INFO, tripCurrent } from './tripCurrent'
import type { ValueCtx } from './valueRules'

export const INTERPLAY: [name: string, rule: (x: ValueCtx) => void][] = [
  ['Ruhepegel an den Gates', driveRules], ['Schalt- und Anlaufzeiten', timing], ['Stromgrenze aus dem Messwiderstand', tripCurrent], ['Bauteile und Leitung im HF-Weg', rfPath], ['Anschwingen des Quarzes', crystalStart],
  ['Messeingänge, Stromwandler und Ausgänge mit offenem Drain', pairRules], ['Vergleich gleicher Kanäle', channels], ['Messabgriff am Messwiderstand', kelvin], ['Platz der Temperaturfühler', sensorPlace], ['Engstellen zwischen Leistungsteilen', bottleneck], ['Trennstrecke zwischen getrennten Massen', isoGap]
]
export const INTERPLAY_INFO: Record<string, [checked: string, limit: string]> = { ...DRIVE_INFO, ...TIMING_INFO, ...TRIP_INFO, ...RF_INFO, ...XTAL_INFO, ...PAIR_INFO, ...CHANNEL_INFO, ...KELVIN_INFO, ...SENSOR_INFO, ...NECK_INFO, ...ISO_INFO }
