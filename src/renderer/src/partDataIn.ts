// Im Hintergrund-Thread als Erstes einbinden: nimmt die Bauteildaten des Fensters entgegen (partData.ts), bevor der Auftrag ankommt
import { takeSheets } from '@core/datasheet/facts'
import { learnCatalog } from '@core/parts/catalog'
import type { PartData } from './partData'

self.addEventListener('message', (e: MessageEvent<Partial<PartData> | null>) => {
  const d = e.data?.partData; if (!d) return
  // nur für diesen Empfänger bestimmt: Der Thread selbst soll die Nachricht nicht für einen Auftrag halten
  e.stopImmediatePropagation(); learnCatalog(d.notes); takeSheets(d.sheets)
})
