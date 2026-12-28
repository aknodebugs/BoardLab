// ECO – Änderungen zwischen Schaltplan und Platine sauber abgleichen.
// Statt blind zu übernehmen, entsteht erst eine Änderungsliste (hinzufügen, entfernen, Bauform tauschen, Wert,
// Netz umbenennen, Pads in andere Netze). Jede Zeile lässt sich abwählen; Wert und Bauform auch in Gegenrichtung
// (Platine → Schaltplan). Wie Netze umbenannt, getauscht, verbunden und getrennt werden und wohin das Kupfer dabei
// geht, steht in netChange.ts.
import type { Board, Footprint } from '../model'
import { flipFootprint, moveFootprint, placeFootprint, rotateFootprint } from '../edit/edit'
import { partLoops } from '../contour'
import { LCSC_KEY, MAN_KEY, MPN_KEY, lcscOf, manufacturerOf, mpnOf, setAliased } from '../export/jlc'
import type { Netlist, Schematic } from './schematic'
import { syncToBoard, withPinNames } from './toBoard'
import { applyNetPlan, netPlan, type CopperFate, type NetPlan } from './netChange'

export { copperCount } from './netChange'

const OHNE = '(ohne Netz)'
export type EcoDir = 'toBoard' | 'toSchematic'
export type EcoChange =
  | { id: string; kind: 'add'; ref: string; value: string; footprint: string; missing?: boolean }
  | { id: string; kind: 'remove'; ref: string; value: string }
  | { id: string; kind: 'value'; ref: string; sch: string; pcb: string }
  | { id: string; kind: 'footprint'; ref: string; sch: string; pcb: string }
  | { id: string; kind: 'rename'; from: string; to: string; pads: number; /** Zeilen, die nur zusammen gehen (Namenstausch) */ with?: string[] }
  | { id: string; kind: 'pads'; net: string; pads: { ref: string; num: string; from: string }[]; copper: CopperFate }
export interface EcoPlan { changes: EcoChange[]; notes: string[]; /** Kurzschlüsse im Schaltplan (Masse an einer Schiene, zwei Spannungen): vor dem Übernehmen nachfragen */ shorts?: string[]; /** Netzänderungen, aus denen die Zeilen entstanden sind */ nets?: NetPlan }
export interface EcoResult { board: Board; schematic: Schematic; applied: number; placed: string[]; notes: string[] }

export const fpId = (f: Footprint) => f.props.FootprintId ?? f.lib
export const sameFp = (a: string, b: string) => a.toUpperCase() === b.toUpperCase() || a.split(':').pop()!.toUpperCase() === b.split(':').pop()!.toUpperCase() && !(a.includes(':') && b.includes(':'))

/**
 * Bauform tauschen: neuer Footprint an derselben Stelle, gleiche Drehung und Seite. Bezeichner, Wert, „nicht bestücken",
 * BOM-/CPL-Ausschluss und Zusatzangaben bleiben; FootprintId = id. Ist id ein LCSC-Footprint, gelten dessen LCSC-Nummer,
 * Hersteller-Teilenummer und Hersteller. Netz je Pad: netFor(Pad) ?? Netz des alten Pads mit gleicher Nummer ?? 0.
 * Ein eigenes 3D-Modell des Bauteils (models3d mit diesem Bezeichner) bleibt, wo es ist – Setzen, Verschieben und Drehen
 * der neuen Bauform würden es sonst ein zweites Mal verschieben und drehen. Das Bauteil rückt ans Ende der Bauteilliste.
 */
export function swapFootprint(b: Board, ref: string, id: string, src: Footprint, netFor?: (padNum: string) => number | undefined): Board {
  const i = b.footprints.findIndex(f => f.ref === ref)
  if (i < 0) return b
  const old = b.footprints[i]
  const gone = new Set(partLoops(b, old))
  let nb = placeFootprint({ ...b, outline: gone.size ? b.outline.filter((_, k) => !gone.has(k)) : b.outline, footprints: b.footprints.filter((_, k) => k !== i) }, src, { x: 0, y: 0 }, 0, old.ref, old.value)
  const ni = nb.footprints.length - 1, nf = nb.footprints[ni]
  nb = moveFootprint(nb, ni, { x: old.at.x - nf.at.x, y: old.at.y - nf.at.y })
  if (old.side === 'bottom') nb = flipFootprint(rotateFootprint(nb, ni, 180 - old.rot), ni) // nach dem Wenden: old.rot
  else if (old.rot) nb = rotateFootprint(nb, ni, old.rot)
  let props: Record<string, string> = { ...old.props, FootprintId: id }
  if (/^LCSC:/i.test(id)) {
    const code = lcscOf(src.props), mpn = mpnOf(src.props), man = manufacturerOf(src.props)
    if (code) props = setAliased(props, 'LCSC', LCSC_KEY, code)
    if (mpn) props = setAliased(props, 'MPN', MPN_KEY, mpn)
    if (man) props = setAliased(props, 'Manufacturer', MAN_KEY, man)
  }
  const oldNet = new Map(old.pads.map(p => [p.num, p.net] as const))
  return {
    ...nb,
    models3d: b.models3d, pourCutouts: b.pourCutouts, // beim Hinlegen wandern beide mit, der Tausch lässt sie stehen
    footprints: nb.footprints.map((f, k) => k !== ni ? f : {
      ...f, props, dnp: old.dnp, excludeFromBom: old.excludeFromBom, excludeFromPos: old.excludeFromPos,
      pads: f.pads.map(p => p.type === 'np_thru' ? p : { ...p, net: netFor?.(p.num) ?? oldNet.get(p.num) ?? 0 })
    }),
    edited: true
  }
}

/** Kurzgeschlossene Versorgungen im Schaltplan: Auf der Platine gäbe es danach nur noch eines der Netze, der Fehler wäre dort nicht mehr zu sehen */
export const shortsOf = (nl: Netlist): string[] => nl.issues.filter(i => i.level === 'error' && /miteinander verbunden$/.test(i.text)).map(i => i.text)

/** Änderungsliste Schaltplan ↔ Platine. */
export function ecoPlan(board: Board, nl: Netlist, footprints?: Map<string, Footprint>): EcoPlan {
  const changes: EcoChange[] = [], notes: string[] = []
  const inSch = new Map(nl.parts.map(p => [p.ref, p]))
  for (const p of nl.parts) {
    const have = board.footprints.find(f => f.ref === p.ref)
    if (!have) { changes.push({ id: 'add:' + p.ref, kind: 'add', ref: p.ref, value: p.value, footprint: p.footprint, missing: !p.footprint || (footprints ? !footprints.has(p.footprint) : undefined) }); continue }
    if (p.value && have.value !== p.value) changes.push({ id: 'value:' + p.ref, kind: 'value', ref: p.ref, sch: p.value, pcb: have.value })
    if (p.footprint && fpId(have) && !sameFp(fpId(have), p.footprint)) changes.push({ id: 'fp:' + p.ref, kind: 'footprint', ref: p.ref, sch: p.footprint, pcb: fpId(have) })
  }
  for (const f of board.footprints) if (f.ref && !inSch.has(f.ref) && !/^(H|MH|TP|FID|LOGO|REF\*)/i.test(f.ref)) changes.push({ id: 'remove:' + f.ref, kind: 'remove', ref: f.ref, value: f.value })

  // Netze: umbenennen (auch im Tausch), sonst einzelne Pads in andere Netze
  const nets = netPlan(board, nl)
  notes.push(...nets.notes)
  for (const r of nets.renames) {
    const ring = nets.rings.find(x => x.includes(r.net))
    changes.push({ id: 'rename:' + r.net, kind: 'rename', from: r.from, to: r.to, pads: r.pads, ...(ring ? { with: ring.filter(n => n !== r.net).map(n => 'rename:' + n) } : {}) })
  }
  if (nets.moves.size) {
    const { copper } = applyNetPlan(board, nl, nets)
    for (const [want, list] of nets.moves) changes.push({ id: 'pads:' + want, kind: 'pads', net: want || OHNE, pads: list.map(({ ref, num, from }) => ({ ref, num, from: from || OHNE })), copper: copper.get(want) ?? 'none' })
  }
  const noPad = [...nl.pinNet.keys()].filter(k => { const [ref, num] = [k.slice(0, k.lastIndexOf(':')), k.slice(k.lastIndexOf(':') + 1)]; const f = board.footprints.find(g => g.ref === ref); return f && !f.pads.some(p => p.num === num) })
  if (noPad.length) notes.push(`Pins ohne passendes Pad im Footprint: ${noPad.slice(0, 12).join(', ')}${noPad.length > 12 ? ' …' : ''} – Footprint oder Pin-Nummern im Symbol prüfen.`)
  const shorts = shortsOf(nl)
  return { changes, notes, nets, ...(shorts.length ? { shorts } : {}) }
}

/** Gewählte Änderungen anwenden. choice[id] = false schaltet eine Zeile ab; dir[id] wählt die Richtung für Wert/Bauform. */
export function applyEco(board: Board, sch: Schematic, nl: Netlist, plan: EcoPlan, choice: Record<string, boolean>, dir: Record<string, EcoDir>, footprints: Map<string, Footprint>): EcoResult {
  const on = (c: EcoChange) => choice[c.id] !== false
  let b = board, s = sch
  let applied = 0
  const notes: string[] = []
  const toSch = (c: EcoChange) => (dir[c.id] ?? 'toBoard') === 'toSchematic'
  // 1) Platine → Schaltplan: Wert und Bauform
  for (const c of plan.changes) {
    if (!on(c) || (c.kind !== 'value' && c.kind !== 'footprint') || !toSch(c)) continue
    s = { ...s, symbols: s.symbols.map(y => y.ref !== c.ref ? y : c.kind === 'value' ? { ...y, value: c.pcb } : { ...y, footprint: c.pcb }) }
    applied++
  }
  // 2) Netze zuerst: Lage und Kupfer passen noch zum Plan. Danach Bauteile entfernen
  const drop = new Set(plan.changes.filter(c => c.kind === 'remove' && on(c)).map(c => (c as { ref: string }).ref))
  const n = applyNetPlan(b, nl, plan.nets ?? netPlan(b, nl), { rename: i => choice['rename:' + i] !== false, move: w => choice['pads:' + w] !== false, gone: drop })
  b = n.board; applied += n.renamed.size + n.moved.size; notes.push(...n.notes)
  /** Pads aus dem Schaltplan anschließen; only: nur diese Pad-Nummern (neue Pads einer getauschten Bauform) */
  const connect = (ref: string, only?: (num: string) => boolean) => {
    b = { ...b, footprints: b.footprints.map(f => f.ref !== ref ? f : { ...f, pads: f.pads.map(p => {
      const want = nl.pinNet.get(ref + ':' + p.num)
      if (want === undefined || p.type === 'np_thru' || (only && !only(p.num))) return p
      const i = n.netFor(want)
      if (i === undefined) { notes.push(`${ref}.${p.num}: nicht an ${want} angeschlossen – den Namen trägt noch ein anderes Netz, dessen Änderung abgewählt ist.`); return p }
      return i === p.net ? p : { ...p, net: i }
    }) }) }
    b = { ...b, nets: n.nets() }
  }
  if (drop.size) { b = { ...b, footprints: b.footprints.filter(f => !drop.has(f.ref)), models3d: b.models3d?.filter(m => !m.ref || !drop.has(m.ref)), ...(b.pourCutouts ? { pourCutouts: b.pourCutouts.filter(c => !c.part || !drop.has(c.part)) } : {}), edited: true }; applied += drop.size }
  // 3) Wert und Bauform zur Platine
  for (const c of plan.changes) {
    if (!on(c) || toSch(c)) continue
    if (c.kind === 'value') { b = { ...b, footprints: b.footprints.map(f => f.ref === c.ref ? { ...f, value: c.sch } : f), edited: true }; applied++ }
    if (c.kind === 'footprint') {
      const src = footprints.get(c.sch), i = b.footprints.findIndex(f => f.ref === c.ref)
      if (!src || i < 0) { notes.push(`${c.ref}: Footprint ${c.sch} nicht gefunden – Bauform nicht getauscht.`); continue }
      // neue Bauform an derselben Stelle, gleiche Drehung und Seite. Pads mit bekannter Nummer behalten ihr Netz (was daran
      // zu ändern war, ist in Schritt 2 geschehen oder abgewählt), nur neue Nummern kommen aus dem Schaltplan
      const had = new Set(b.footprints[i].pads.filter(p => p.type !== 'np_thru').map(p => p.num))
      b = swapFootprint(b, c.ref, c.sch, src); applied++
      connect(c.ref, num => !had.has(num))
      if (b.models3d?.some(m => m.ref === c.ref)) notes.push(`${c.ref}: Das eigene 3D-Modell bleibt an seinem Platz, passt aber vielleicht nicht zur neuen Bauform – in der 3D-Ansicht prüfen.`)
    }
  }
  // 4) Hinzufügen (neben die Platine), nur die gewählten
  const adds = plan.changes.filter((c): c is Extract<EcoChange, { kind: 'add' }> => c.kind === 'add' && on(c)).map(c => c.ref)
  let placed: string[] = []
  if (adds.length) {
    const r = syncToBoard(b, { ...nl, parts: nl.parts.filter(p => adds.includes(p.ref)), pinNet: new Map() }, footprints)
    b = r.board; placed = r.placed; applied += r.placed.length
    for (const m of r.missing) notes.push(`${m.ref}: Footprint ${m.footprint || '(keiner)'} fehlt – nicht gesetzt.`)
  }
  for (const ref of placed) connect(ref)
  return { board: withPinNames(b, s), schematic: s, applied, placed, notes }
}
