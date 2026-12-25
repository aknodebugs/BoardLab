// Ergebnis des Bereichs „Firmware“ für die Befunde des Prüfstands. Der Bereich ist nur eingehängt, solange er offen ist; deshalb liegt
// sein letzter Stand hier. Er gilt nur für genau die Platine, mit der gerechnet wurde.
import { useSyncExternalStore } from 'react'
import type { Board } from '@core/model'
import type { FirmwareReport } from '@core/review/findings'

let state: { board: Board; key: string; fw: FirmwareReport } | undefined
const ears = new Set<() => void>()
export function publishFirmware(board: Board, fw: FirmwareReport) {
  const key = JSON.stringify(fw)
  if (state?.board === board && state.key === key) return
  state = { board, key, fw }; ears.forEach(f => f())
}
export function useFirmware(board: Board): FirmwareReport | undefined {
  const s = useSyncExternalStore(f => { ears.add(f); return () => ears.delete(f) }, () => state)
  return s?.board === board ? s.fw : undefined
}
