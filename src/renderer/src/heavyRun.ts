// Die Rechnungen hinter heavyJob.ts: dieselben für das Fenster (kleine Platinen) und den Hintergrund-Thread (heavyWorker.ts).
import type { Board } from '@core/model'
import type { PartLibrary } from '@core/parts/resolve'
import { orderCheck, orderWaivable, type OrderExtra, type PartInfo } from '@core/export/order'
import { stressTest } from '@core/quality/stress'
import { chipTable } from '@core/review/chipReview'
import { designReview } from '@core/review/review'
import { waiverEntries } from '@core/review/waiverReport'
import { checkPoints, checksData, type ChecksInput } from './checksData'
import { safeDrc } from './safeDrc'

export interface OrderInput { board: Board; parts?: Record<string, PartInfo | null>; qty: number; extra: OrderExtra }
const order = ({ board, parts, qty, extra }: OrderInput) => { const res = orderCheck(board, parts, qty, extra); return { res, entries: waiverEntries(board, { order: [...res.items, ...res.waived.map(w => w.item)].map(orderWaivable), known: { parts, checks: extra.checks } }) } }

export const HEAVY = {
  drc: (i: { board: Board }) => safeDrc(i.board),
  checks: (i: ChecksInput) => checksData(i),
  order,
  points: (i: ChecksInput) => checkPoints(checksData(i)),
  chips: (i: { board: Board }) => { try { return { rows: chipTable(i.board, designReview(i.board)) } } catch (e) { return { rows: null, why: (e as Error).message } } },
  stress: (i: { board: Board; lib: PartLibrary }) => stressTest(i.board, Object.keys(i.lib).length ? { lib: i.lib } : {})
}
export type HeavyKind = keyof typeof HEAVY
export type HeavyIn = { [K in HeavyKind]: Parameters<typeof HEAVY[K]>[0] }
export type HeavyOut = { [K in HeavyKind]: ReturnType<typeof HEAVY[K]> }
