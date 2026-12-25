// Ausführung der Platine: Lack, Oberfläche, abgedeckte Vias, Dicke und Kupfer. Jede Änderung liefert eine neue Platine
// (ein Rückgängig-Schritt). orderLines fasst zusammen, was im Bestellformular anzugeben ist.
import type { Board } from '../model'
import { isInner } from './layers'
import { STACKUPS, stackupOf, setStackup } from '../stackup'

export type MaskKey = 'green' | 'black' | 'blue' | 'red' | 'white' | 'purple' | 'yellow'
export const MASK_LABEL: Record<MaskKey, string> = { green: 'Grün', purple: 'Violett', red: 'Rot', yellow: 'Gelb', blue: 'Blau', white: 'Weiß', black: 'Schwarz' }
export const FINISH_LABEL = { hasl: 'HASL (Zinn)', enig: 'ENIG (Gold)' } as const
const mm = (v: number) => String(+v.toFixed(3)).replace('.', ',')
const known = (m?: string): MaskKey | undefined => m && Object.hasOwn(MASK_LABEL, m) ? m as MaskKey : undefined

/** Druckfarbe zum Lack: ink wie in der 3D-Ansicht gezeigt, why als Satz für den Nutzer */
export function silkInk(mask: MaskKey): { ink: 'white' | 'black'; label: string; why: string } {
  if (mask === 'white') return { ink: 'black', label: 'Schwarz', why: 'Folgt aus dem Lack: Auf weißem Lack wird schwarz gedruckt, weiße Schrift wäre nicht zu sehen.' }
  if (mask === 'yellow') return { ink: 'black', label: 'Schwarz', why: 'Folgt aus dem Lack: Auf Gelb ist schwarze Schrift am besten zu lesen. Manche Fertiger drucken hier weiß – beim Bestellen nachsehen.' }
  return { ink: 'white', label: 'Weiß', why: 'Folgt aus dem Lack: Auf dunklem oder farbigem Lack wird weiß gedruckt.' }
}

/** Nur ändern, was gewählt wurde: Was die Datei nicht nennt, bleibt unbekannt. Die Oberfläche gilt auch für den Fertigervergleich. */
export function setLook(b: Board, p: Partial<NonNullable<Board['look']>>): Board {
  return { ...b, look: { ...b.look, ...p }, ...(p.finish ? { fabCompare: { ...b.fabCompare, finish: p.finish } } : {}) }
}

export interface ViaCover { total: number; covered: number; open: number; /** nur auf einer Seite abgedeckt */ half: number }
export function viaCover(b: Board): ViaCover {
  const L = b.copperLayers, out: ViaCover = { total: b.vias.length, covered: 0, open: 0, half: 0 }
  for (const v of b.vias) {
    // verdeckte Vias erreichen keine Außenlage, dort gibt es nichts abzudecken
    const top = !v.span || v.span.includes(L[0]), bot = !v.span || v.span.includes(L[L.length - 1])
    const o = (top && v.tentTop === false ? 1 : 0) + (bot && v.tentBottom === false ? 1 : 0), all = (top ? 1 : 0) + (bot ? 1 : 0)
    if (!o) out.covered++; else if (o === all) out.open++; else out.half++
  }
  return out
}
export function setViaCover(b: Board, covered: boolean): Board {
  return { ...b, vias: b.vias.map(v => { const { tentTop: _t, tentBottom: _b, ...rest } = v; return covered ? rest : { ...rest, tentTop: false, tentBottom: false } }), edited: true }
}

/** Dicken aus der Fähigkeitsliste von JLCPCB für FR4 bis 10 Lagen (jlcpcb.com/capabilities/pcb-capabilities, 12/2026) */
export const THICKNESS = [0.4, 0.6, 0.8, 1, 1.2, 1.6, 2]
/** Endkupfer in mm: außen 1 und 2 oz, innen 0,5 oz (15,2 µm im gepressten Aufbau), 1 und 2 oz (gleiche Quelle) */
export const COPPER = { outer: [0.035, 0.07], inner: [0.0152, 0.035, 0.07] }
export const ozText = (t: number) => t > 0.012 && t < 0.02 ? '½ oz' : Math.abs(t - 0.035) < 0.0055 ? '1 oz' : Math.abs(t - 0.07) < 0.006 ? '2 oz' : Math.abs(t - 0.105) < 0.008 ? '3 oz' : ''

/** Plattendicke; ein gewählter Aufbau aus vier oder mehr Lagen gilt nur für seine Dicke und entfällt sonst. */
export function setThickness(b: Board, t: number): { board: Board; note: string } {
  if (Math.abs(t - b.thickness) < 1e-6) return { board: b, note: '' }
  const st = b.stackup && STACKUPS[b.stackup.id], keep = !b.stackup || b.copperLayers.length <= 2 && !b.stackup.diel || !!st && st.thickness === t
  const board: Board = { ...b, thickness: t }
  if (!keep) delete board.stackup
  return { board, note: keep ? '' : `Der Lagenaufbau galt für ${mm(b.thickness)} mm und ist nicht mehr gesetzt.` }
}
/** Kupferdicke der Lagen außen oder innen; undefined = nicht bekannt oder nicht einheitlich */
export function copperOf(b: Board, where: 'outer' | 'inner'): { mm?: number; mixed: boolean; layers: string[] } {
  const layers = b.copperLayers.filter(l => isInner(l) === (where === 'inner')), v = layers.map(l => b.copperThickness[l])
  const same = v.length > 0 && v.every(x => x !== undefined && Math.abs(x - v[0]) < 1e-6)
  return { ...(same ? { mm: v[0] } : {}), mixed: !same && v.some(x => x !== undefined), layers }
}
export const setCopper = (b: Board, where: 'outer' | 'inner', t: number): Board => ({ ...b, copperThickness: { ...b.copperThickness, ...Object.fromEntries(copperOf(b, where).layers.map(l => [l, t])) } })

/** Aufbau aus der Tabelle samt der Dicke, für die er gilt */
export function chooseStackup(b: Board, id: string): Board {
  const s = STACKUPS[id], n = setStackup(b, id).board
  return s && s.layers > 2 ? { ...n, thickness: s.thickness } : n
}

/** Angaben für das Bestellformular; open = steht nirgends und muss noch gewählt werden */
export function orderLines(b: Board): { name: string; value: string; open?: boolean }[] {
  const m = known(b.look?.mask), f = b.look?.finish, v = viaCover(b), st = stackupOf(b), multi = b.copperLayers.length > 2
  const cu = (w: 'outer' | 'inner') => { const c = copperOf(b, w); return c.mm === undefined ? { value: c.mixed ? 'je Lage verschieden' : 'nicht bekannt', open: true } : { value: `${mm(c.mm * 1000)} µm${ozText(c.mm) ? ` (${ozText(c.mm)})` : ''}` } }
  return [
    { name: 'Kupferlagen', value: String(b.copperLayers.length) },
    { name: 'Größe', value: `${mm(+(b.bbox.maxX - b.bbox.minX).toFixed(2))} × ${mm(+(b.bbox.maxY - b.bbox.minY).toFixed(2))} mm` },
    { name: 'Plattendicke', value: `${mm(b.thickness)} mm` },
    { name: 'Lötstopplack', value: m ? MASK_LABEL[m] : b.look?.mask ?? 'noch nicht gewählt', ...(m || b.look?.mask ? {} : { open: true }) },
    { name: 'Druckfarbe', value: m ? silkInk(m).label : 'folgt aus dem Lack', ...(m ? {} : { open: true }) },
    { name: 'Oberfläche', value: f ? FINISH_LABEL[f] : 'noch nicht gewählt', ...(f ? {} : { open: true }) },
    { name: 'Kupfer außen', ...cu('outer') },
    ...(multi ? [{ name: 'Kupfer innen', ...cu('inner') }, { name: 'Lagenaufbau', value: st.assumed ? `${st.name} (angenommen)` : st.name, ...(st.assumed ? { open: true } : {}) }] : []),
    { name: 'Vias', value: !v.total ? 'keine' : v.covered === v.total ? `abgedeckt (${v.total})` : v.open === v.total ? `offen (${v.total})` : `${v.covered} abgedeckt, ${v.open + v.half} ganz oder einseitig offen` }
  ]
}
export const orderText = (b: Board): string => [`Bestellangaben „${b.name}“`, ...orderLines(b).map(l => `${l.name}: ${l.value}`)].join('\r\n')
