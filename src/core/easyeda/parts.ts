// Bauteil-Helfer für beide EasyEDA-Formate (Standard, Pro) und die Online-Bauteilsuche.
import type { Footprint, Pad, Vec2 } from '../model'
import { emptyBBox, padOutline, pointInPoly, rotate, shapeBBox } from '../geom'

export const blankFootprint = (ref: string, lib: string): Footprint => ({
  ref, value: '', lib, at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: [], graphics: [], localGraphics: [], texts: [], models: [], props: {},
  dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false
})

/** Einzelnes Pad oder Loch ohne Bauteil als eigenes kleines Bauteil: Lötpad, Prüfpunkt, Passermarke oder Befestigungsloch */
export function padPart(p: Pad, ref: string, kind: 'pad' | 'test' | 'fiducial' | 'hole'): Footprint {
  const [lib, value] = kind === 'test' ? ['TestPoint', 'Prüfpunkt'] : kind === 'fiducial' ? ['Fiducial', 'Passermarke'] : kind === 'hole' ? ['MountingHole', 'Befestigungsloch'] : ['SolderPad', 'Lötpad']
  return {
    ...blankFootprint(ref, 'EasyEDA:' + lib), value, at: p.at, side: p.layers.some(l => l.startsWith('F.')) || !p.layers.some(l => l.startsWith('B.')) ? 'top' : 'bottom',
    pads: [{ ...p, local: { x: 0, y: 0 }, num: p.type === 'np_thru' ? '' : '1' }], excludeFromBom: true, excludeFromPos: true, tht: !!p.drill, ...(kind === 'test' || kind === 'fiducial' ? { role: kind } : {})
  }
}

/**
 * Bezugspunkt eines Bauteils. set = Angabe der Datei. Liegt sie weit neben Pads und Zeichnung (alte Bauformen ohne gesetzten Ursprung,
 * bis 1 m daneben), gilt die Mitte der Pads: Sonst würfe Drehen das Teil von der Platine, und die Bestückungsliste nennt diesen Punkt.
 */
export function refPoint(set: Vec2, pads: Vec2[], drawn: Vec2[]): Vec2 {
  const box = emptyBBox(), dot = (p: Vec2) => shapeBBox({ t: 'line', a: p, b: p, w: 0 }, box)
  pads.forEach(dot); const c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }; drawn.forEach(dot)
  return pads.length && Math.hypot(Math.max(0, box.minX - set.x, set.x - box.maxX), Math.max(0, box.minY - set.y, set.y - box.maxY)) > 5 ? c : set
}
/** Hinweis zu Bauteilen, deren Bezugspunkt versetzt wurde */
export const refNote = (refs: string[]) => `Bei ${refs.length} Bauteil(en) liegt der Bezugspunkt in EasyEDA weit neben dem Teil. BoardLab setzt ihn in die Mitte der Pads, auf der Platine bewegt sich dadurch nichts: ${refs.slice(0, 20).join(', ')}${refs.length > 20 ? ' …' : ''}`

/** Zählt Zeilen, die sich nicht lesen ließen: In heilen Dateien kommt das nicht vor (nachgezählt an 217 000 Zeilen) */
export interface Lost { n: number }
export const lostNote = (l: Lost): string[] => l.n ? [`${l.n} Zeile(n) der Datei sind beschädigt und fehlen – Platine und Schaltplan können unvollständig sein. Bitte neu kopieren oder in EasyEDA Pro noch einmal speichern.`] : []

const boardLabel = (p: { title: string; parts: number }) => `„${p.title || 'ohne Namen'}" (${p.parts} Bauteile)`
/** Hinweis, dass außer der geöffneten noch andere Platinen in der Datei liegen */
export const othersNote = <T extends { title: string; parts: number }>(all: T[], pick: T) => `Das Projekt enthält ${all.length} Platinen – geöffnet ist ${boardLabel(pick)}. Außerdem darin: ${all.filter(p => p !== pick).map(boardLabel).join(', ')}.`

/** Platine wählen: nach Kennung oder Name; ohne Wunsch die erste (umfangreichste). Eine unbekannte ist ein Fehler, keine stille andere Platine. */
export function pickBoard<T extends { title: string; parts: number }>(all: T[], wanted: string | undefined, id: (p: T) => string): T | undefined {
  if (!wanted || !all.length) return all[0]
  const low = wanted.toLowerCase(), hit = all.find(p => id(p) === wanted) ?? all.find(p => p.title.toLowerCase() === low)
  if (!hit) throw new Error(`Eine Platine „${wanted}" gibt es in diesem Projekt nicht. Vorhanden: ${all.map(boardLabel).join(', ')}.`)
  return hit
}

export interface PartVia { at: Vec2; d: number; drill: number; openTop?: boolean; openBottom?: boolean }
/**
 * Vias, die zur Bauform gehören (Wärmevias unter einem Kühlpad): Sie werden zu Durchsteckpads mit der Nummer des Pads, in dem
 * sie liegen, und bleiben so beim Verschieben am Bauteil. Zurück kommen die Vias, die in keinem Pad des Bauteils liegen.
 */
export function addPartVias<T extends PartVia>(f: Footprint, vias: T[], copperLayers: string[]): T[] {
  const smd = f.pads.filter(p => p.type === 'smd'), out = smd.map(p => padOutline(p))
  return vias.filter(v => {
    const i = out.findIndex(o => pointInPoly(v.at.x, v.at.y, o)); if (i < 0 || !(v.drill > 0)) return true
    f.pads.push({
      num: smd[i].num, type: 'thru', shape: 'circle', at: v.at, local: rotate({ x: v.at.x - f.at.x, y: v.at.y - f.at.y }, -f.rot), rot: f.rot, size: { x: v.d, y: v.d }, rratio: 0, drill: { d: v.drill },
      layers: [...copperLayers, ...(v.openTop ? ['F.Mask'] : []), ...(v.openBottom ? ['B.Mask'] : [])], net: smd[i].net
    })
    return false
  })
}

/**
 * Bedrahtetes Bauteil? Nur wenn es mindestens so viele Durchsteck- wie SMD-Anschlüsse hat: Eine USB-Buchse mit zwei Laschen oder
 * ein Taster mit Führungszapfen wird trotzdem maschinell bestückt und gehört in die Bestückungsliste. Wärmevias zählen nicht.
 */
export function isTht(pads: Pad[]): boolean {
  const smd = new Set(pads.filter(p => p.type === 'smd').map(p => p.num)), thru = new Set(pads.filter(p => p.type === 'thru' && !smd.has(p.num)).map(p => p.num))
  return thru.size > 0 && thru.size >= smd.size
}
