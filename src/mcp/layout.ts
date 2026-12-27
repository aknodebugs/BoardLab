// Anordnung für die Sitzung: Leistungsteil vorbereiten, Varianten rechnen, Flächen nachziehen, die besten verlegen lassen.
// Die Sitzung reicht nur ihre Platine, den Router und die Meldungen herein.
import type { Board } from '../core/model'
import { arrangePowerStage, clearPowerCopper, findPowerStage, powerCopper, type PowerStage } from '../core/design/powerStage'
import { autoPlace, placeGroups, type PlaceResult, type Side } from '../core/design/place'
import { layoutVariants, type LayoutOptions, type LayoutResult } from '../core/design/layout'
import { hasArms, motorPlugs, settled } from '../core/design/layout/keep'
import { arrangeRefs } from '../core/edit/labels'
import { bodyBox } from '../core/edit/edit'
import { refillZones } from '../core/edit/pour'
import { isRectBoard } from '../core/schematic/toBoard'

export interface PlaceArgs {
  gap?: number; margin?: number; fit?: boolean; seed?: number; aspect?: number; keep_routes?: boolean; power?: boolean; power_edge?: string
  width?: number; height?: number; fixed?: string[]; edges?: Record<string, string>
  /** auch bewusst gesetzte Stecker, Taster und das Funkmodul neu setzen */ all?: boolean; /** Platine ist ein Rahmen: Motoranschlüsse an die Ecken */ frame?: boolean
  /** Löcher aus dem Entwurf: dürfen in die Ecken gesetzt werden */ holesFree?: boolean; holePitch?: number
}
export interface Candidate extends LayoutResult { stage: PowerStage | null; /** Platine mit Flächen, bereit zum Verlegen */ ready: Board }

/** Kupferflächen, die die ganze Platine bedeckten, folgen dem neuen Umriss (kommt aus der Sitzung) */
type Follow = (before: Board, after: Board) => Board

/** Varianten der Anordnung, beste zuerst. Der alte Packer springt ein, wenn die neue Anordnung nicht sauber aufgeht. */
export function candidates(board: Board, a: PlaceArgs, o: { variants: number; from?: number; known?: number; work?: number; follow: Follow; onProgress?: (t: string) => void; shouldStop?: () => boolean }): Candidate[] {
  let b = board
  if (!a.keep_routes && (b.tracks.length || b.vias.length)) b = { ...b, tracks: [], vias: [], edited: true }
  const hadFirm = !!b.pours?.some(p => p.firm)
  // Rahmen mit feststehenden Motorgruppen: ihre Flächen und Vias bleiben
  const plugs = a.frame || hasArms(b) ? motorPlugs(b) : [], set = plugs.length > 0 && plugs.every(i => a.fixed?.includes(b.footprints[i].ref))
  if (set && board.vias.some(v => v.stitch)) b = { ...b, vias: board.vias.filter(v => v.stitch) }
  if (!set) b = clearPowerCopper(b)
  let stage = a.power === false ? null : findPowerStage(b)
  const isSide = (s: unknown): s is Side => ['left', 'right', 'bottom', 'top'].includes(String(s))
  const side = isSide(a.power_edge) ? a.power_edge : undefined
  const wrong = Object.entries(a.edges ?? {}).filter(([r, s]) => !isSide(s) || !board.footprints.some(f => f.ref === r))
  if (wrong.length) throw new Error(`edges: ${wrong.map(([r, s]) => `${r} = ${s}`).join(', ')} – erlaubt sind vorhandene Bauteile mit left, right, top oder bottom.`)
  const edges = Object.fromEntries(Object.entries(a.edges ?? {}).filter((e): e is [string, Side] => isSide(e[1])))
  // steht ein Teil des Leistungsteils fest, wird er nicht als Einheit gebildet
  const held = new Set(a.fixed ?? [])
  // Rahmen: Motoranschlüsse sitzen an ihren Armen, nicht als Reihe eines Leistungsteils
  const arms = plugs
  let arr = stage && !arms.length ? arrangePowerStage(b, stage, { side }) : null
  if (arr && held.size) { const g = placeGroups(b); if (arr.join.groups.some(id => (g.get(id) ?? []).some(r => held.has(r)))) arr = null }
  // Leistungsflächen gibt es nur zu einer Anordnung, die BoardLab selbst gesetzt hat
  if (!arr && !hadFirm) stage = null
  const fit = !held.size && (a.fit ?? true)
  // einen freien Umriss oder eigene Ausschnitte gibt das Gehäuse vor: nur auf ausdrücklichen Wunsch durch ein Rechteck ersetzen
  if (fit && !isRectBoard(b) && a.fit === undefined && b.outline[0]?.length) return candidates(board, { ...a, fit: false }, o)
  const opt: LayoutOptions = { gap: a.gap, margin: a.margin, fit, seed: a.seed, aspect: a.aspect, width: a.width, height: a.height, fixed: a.fixed, edges, holesFree: a.holesFree, holePitch: a.holePitch, arms, variants: o.variants, from: o.from, known: o.known, work: o.work, onProgress: o.onProgress, shouldStop: o.shouldStop, ...(arr ? { join: [arr.join] } : {}) }
  let list = layoutVariants(arr?.board ?? b, opt)
  if (!o.from && !list.some(l => l.clean) && !(a.fixed ?? []).length && !a.width && !a.height && (fit || isRectBoard(b))) {
    const r: PlaceResult = autoPlace(arr?.board ?? b, { gap: a.gap, margin: a.margin, fit, seed: a.seed, aspect: a.aspect, ...(arr ? { join: [arr.join] } : {}) })
    if (!r.outside.length) list = [{ ...r, cost: Infinity, wire: 0, crossings: 0, clean: true, aspect: r.w / r.h, seed: 0 }, ...list]
  }
  return list.map(l => {
    const nb = o.follow(b, l.board)
    return { ...l, stage, ready: stage ? powerCopper(nb, stage) : hadFirm ? refillZones(nb).board : nb }
  })
}

/**
 * Was auto_place stehen lässt: festgesetzte und genannte Teile; auf einer schon angeordneten Platine auch alles, was bewusst
 * sitzt. Wer ausdrücklich ein neues Format oder eine andere Kante für den Leistungsteil will, meint alles – außer bei freiem
 * Umriss, den gibt das Gehäuse vor.
 */
export function heldParts(b: Board, a: PlaceArgs): { fixed: string[]; kept: string[] } {
  const lock = b.footprints.filter(f => f.locked && f.ref).map(f => f.ref), named = [...new Set([...(a.fixed ?? []), ...lock])], moved = new Set(Object.keys(a.edges ?? {}))
  const anew = a.all || (isRectBoard(b) && (a.fit === true || !!a.aspect || !!a.width || !!a.height || !!a.power_edge))
  const kept = anew ? [] : settled(b).filter(r => !moved.has(r) && !named.includes(r))
  if (kept.length) {
    // steht eine Klemme des Leistungsteils, bleibt er samt seinen Kupferflächen als Ganzes stehen
    const st = a.power === false ? null : findPowerStage(b)
    if (st && b.pours?.some(p => p.firm)) { const g = placeGroups(b), l = [st.input, ...(st.cap ? [st.cap.group] : []), ...st.channels.flatMap(c => [...g].filter(([, r]) => r.includes(c.q) || r.includes(c.term)).map(([id]) => id))].flatMap(id => g.get(id) ?? []); if (l.some(r => kept.includes(r))) for (const r of l) if (!kept.includes(r) && !named.includes(r)) kept.push(r) }
  }
  return { fixed: [...named, ...kept], kept }
}

/** Kleinste Platine, die bei dieser Breite bzw. Höhe reicht – für die ehrliche Meldung, wenn das Wunschmaß zu klein ist. */
export function smallestFor(board: Board, a: PlaceArgs, w: number, h: number): { w: number; h: number } | null {
  const stage = a.power === false ? null : findPowerStage(board), arms = a.frame ? motorPlugs(board) : [], arr = stage && !arms.length ? arrangePowerStage(board, stage, {}) : null
  const l = layoutVariants(arr?.board ?? board, { gap: a.gap, margin: a.margin, fit: true, aspect: w / h, arms, variants: 1, ...(arr ? { join: [arr.join] } : {}) }).find(x => x.clean)
  return l ? { w: l.w, h: l.h } : null
}

export const bodiesOf = (b: Board) => b.footprints.map((f, fp) => { const x = bodyBox(f); return { minX: x[0], minY: x[1], maxX: x[2], maxY: x[3], side: f.side, fp } })
/** Bezeichner neben die Bauteile setzen, ohne Pads, Vias und Nachbarteile zu treffen. */
export function tidyRefs(b: Board): { board: Board; stuck: string[] } {
  const r = arrangeRefs(b, undefined, bodiesOf(b))
  return { board: r.board, stuck: r.stuck }
}
