// Referenzspannung am Rückführeingang eines Reglers: nachgelesene Tabelle, sonst das geladene Datenblatt, sonst der Richtwert der Tabelle
import { withSheet } from '../datasheet/feed'
import type { Footprint } from '../model'
import { findSeed } from '../parts/db'
import { vrefOf, type VrefRow } from '../sim/models'

type Part = Pick<Footprint, 'ref' | 'value' | 'props' | 'lib'> & Partial<Pick<Footprint, 'pads'>>
/** loose: Das Blatt nennt nur den typischen Wert. Die Ausgangsspannung lässt sich damit rechnen, ihre Streuung nicht */
export type SheetVref = VrefRow & { loose?: true }
export function sheetVref(f: Part): SheetVref | undefined {
  const s = withSheet({ ...f, props: f.props ?? {} }, findSeed(f.value, f.props?.LibRef ?? '', f.lib.split(':').pop() ?? ''))?.vref
  return s && { name: f.value, min: s.min ?? s.typ, typ: s.typ, max: s.max ?? s.typ, trust: 'datenblatt', src: s.from, ...(s.min === undefined ? { loose: true as const } : {}) }
}
export function vrefFor(f: Part, ...texts: string[]): SheetVref | undefined {
  const row = texts.map(vrefOf).find(Boolean); if (row?.trust === 'datenblatt') return row
  const s = sheetVref(f); return s ? { ...s, ...(row?.iadj ? { iadj: row.iadj } : {}) } : row
}
