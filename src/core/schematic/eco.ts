// ECO – Änderungen zwischen Schaltplan und Platine sauber abgleichen.
// Statt blind zu übernehmen, entsteht erst eine Änderungsliste (hinzufügen, entfernen, Bauform tauschen, Wert,
// Netz umbenennen, Pads in andere Netze). Jede Zeile lässt sich abwählen; Wert und Bauform auch in Gegenrichtung
// (Platine → Schaltplan). Beim Umbenennen bleibt das Kupfer am Netz; wechselt ein Pad das Netz, wandert die daran
// hängende Leiterbahn mit, solange sie an keinem anderen Pad des alten Netzes hängt – sonst gibt es einen Hinweis.
import type { Board, Footprint, Vec2 } from '../model'
import { isFiducial, isTestPoint } from '../model'
import { distToSegment, padPolygon, pointInPoly } from '../geom'
import { flipFootprint, moveFootprint, placeFootprint, rotateFootprint } from '../edit/edit'
import { LCSC_KEY, MAN_KEY, MPN_KEY, lcscOf, manufacturerOf, mpnOf, setAliased } from '../export/jlc'
import type { Netlist, Schematic } from './schematic'
import { syncToBoard } from './toBoard'
import { renameNetKeys } from '../rules'

export type EcoDir = 'toBoard' | 'toSchematic'
export type EcoChange =
  | { id: string; kind: 'add'; ref: string; value: string; footprint: string; missing?: boolean }
  | { id: string; kind: 'remove'; ref: string; value: string }
  | { id: string; kind: 'value'; ref: string; sch: string; pcb: string }
  | { id: string; kind: 'footprint'; ref: string; sch: string; pcb: string }
  | { id: string; kind: 'rename'; from: string; to: string; pads: number }
  | { id: string; kind: 'pads'; net: string; pads: { ref: string; num: string; from: string }[]; copper: 'follows' | 'conflict' | 'none' }
export interface EcoPlan { changes: EcoChange[]; notes: string[] }
export interface EcoResult { board: Board; schematic: Schematic; applied: number; placed: string[]; notes: string[] }

export const fpId = (f: Footprint) => f.props.FootprintId ?? f.lib
/** Prüfpunkt oder Passermarke, die nur auf der Platine steht: hängt am Kupfer und zieht mit, statt mitzureden */
const special = (f: Footprint, inSch: { has(ref: string): boolean }) => !inSch.has(f.ref) && (isTestPoint(f) || isFiducial(f))
export const sameFp = (a: string, b: string) => a.toUpperCase() === b.toUpperCase() || a.split(':').pop()!.toUpperCase() === b.split(':').pop()!.toUpperCase() && !(a.includes(':') && b.includes(':'))

/** Kupfer (Leiterbahnen, Vias) eines Netzes, das an einem Pad hängt – und welche anderen Pads es erreicht. */
function copperAt(board: Board, fi: number, pi: number): { tracks: number[]; vias: number[]; pads: [number, number][] } {
  const f = board.footprints[fi], pad = f.pads[pi], net = pad.net
  const tracks: number[] = [], vias: number[] = [], pads: [number, number][] = []
  if (!net) return { tracks, vias, pads }
  const tIn = new Set<number>(), vIn = new Set<number>()
  const touchesPad = (p: Vec2, w: number, layer: string | undefined, pd: typeof pad) => (!layer || pd.layers.includes(layer) || pd.type === 'thru') && pointInPoly(p.x, p.y, padPolygon(pd.at, pd.size, pd.rot, pd.shape, pd.rratio, w / 2 + 0.005))
  const todo: { p: Vec2; layer?: string }[] = []
  for (let k = 0; k < board.tracks.length; k++) { const t = board.tracks[k]; if (t.net === net && (touchesPad(t.a, t.w, t.layer, pad) || touchesPad(t.b, t.w, t.layer, pad))) { tIn.add(k); todo.push({ p: t.a, layer: t.layer }, { p: t.b, layer: t.layer }) } }
  for (let k = 0; k < board.vias.length; k++) { const v = board.vias[k]; if (v.net === net && touchesPad(v.at, v.d, undefined, pad)) { vIn.add(k); todo.push({ p: v.at }) } }
  while (todo.length) {
    const { p, layer } = todo.pop()!
    for (let k = 0; k < board.tracks.length; k++) {
      if (tIn.has(k)) continue
      const t = board.tracks[k]
      if (t.net !== net || (layer && t.layer !== layer)) continue
      const tol = t.w / 2
      if (Math.hypot(t.a.x - p.x, t.a.y - p.y) <= tol || Math.hypot(t.b.x - p.x, t.b.y - p.y) <= tol) { tIn.add(k); todo.push({ p: t.a, layer: t.layer }, { p: t.b, layer: t.layer }) }
    }
    for (let k = 0; k < board.vias.length; k++) {
      if (vIn.has(k)) continue
      const v = board.vias[k]
      if (v.net === net && Math.hypot(v.at.x - p.x, v.at.y - p.y) <= v.d / 2) { vIn.add(k); todo.push({ p: v.at }) }
    }
  }
  // erreichte Pads (außer dem Ausgangspad)
  board.footprints.forEach((g, gi) => g.pads.forEach((q, qi) => {
    if (q.net !== net || (gi === fi && qi === pi)) return
    if ([...tIn].some(k => { const t = board.tracks[k]; return touchesPad(t.a, t.w, t.layer, q) || touchesPad(t.b, t.w, t.layer, q) }) || [...vIn].some(k => touchesPad(board.vias[k].at, board.vias[k].d, undefined, q))) pads.push([gi, qi])
  }))
  tracks.push(...tIn); vias.push(...vIn)
  return { tracks, vias, pads }
}

/** Zahl der Leiterbahnen und Vias, die an den Pads eines Bauteils hängen (auch über andere Bahnen). */
export function copperCount(board: Board, fi: number): number {
  const f = board.footprints[fi]
  if (!f) return 0
  const t = new Set<number>(), v = new Set<number>()
  f.pads.forEach((_, pi) => { const c = copperAt(board, fi, pi); c.tracks.forEach(k => t.add(k)); c.vias.forEach(k => v.add(k)) })
  return t.size + v.size
}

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
  let nb = placeFootprint({ ...b, footprints: b.footprints.filter((_, k) => k !== i) }, src, { x: 0, y: 0 }, 0, old.ref, old.value)
  const ni = nb.footprints.length - 1, nf = nb.footprints[ni]
  nb = moveFootprint(nb, ni, { x: old.at.x - nf.at.x, y: old.at.y - nf.at.y })
  if (old.side === 'bottom') { if (old.rot) nb = rotateFootprint(nb, ni, -old.rot); nb = flipFootprint(nb, ni) }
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
    models3d: b.models3d,
    footprints: nb.footprints.map((f, k) => k !== ni ? f : {
      ...f, props, dnp: old.dnp, excludeFromBom: old.excludeFromBom, excludeFromPos: old.excludeFromPos,
      pads: f.pads.map(p => p.type === 'np_thru' ? p : { ...p, net: netFor?.(p.num) ?? oldNet.get(p.num) ?? 0 })
    }),
    edited: true
  }
}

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

  // Netze: welche Schaltplan-Netze bekommen die Pads der Platinennetze?
  const target = new Map<number, Map<string, { ref: string; num: string; fi: number; pi: number }[]>>()
  board.footprints.forEach((f, fi) => {
    if (!inSch.has(f.ref)) return
    f.pads.forEach((p, pi) => {
      if (p.type === 'np_thru') return
      const want = nl.pinNet.get(f.ref + ':' + p.num)
      if (want === undefined) return
      const m = target.get(p.net) ?? new Map(); const l = m.get(want) ?? []; l.push({ ref: f.ref, num: p.num, fi, pi }); m.set(want, l); target.set(p.net, m)
    })
  })
  const nameOf = (n: number) => board.nets[n] ?? ''
  const eq = (a: string, b: string) => a.toUpperCase() === b.toUpperCase()
  const renamed = new Set<number>()
  const boardNetOf = (name: string) => board.nets.findIndex((n, i) => i > 0 && eq(n, name))
  // Umbenennung: alle Pads eines Platinennetzes wollen dasselbe andere Netz, und dieses Netz hat keine Pads woanders
  for (const [n, m] of target) {
    if (!n || m.size !== 1) continue
    const [want, list] = [...m][0]
    if (!want || eq(want, nameOf(n))) continue
    const other = boardNetOf(want)
    const elsewhere = other > 0 && board.footprints.some(f => !special(f, inSch) && f.pads.some(p => p.net === other))
    const allPads = board.footprints.reduce((s, f) => s + (special(f, inSch) ? 0 : f.pads.filter(p => p.net === n && p.type !== 'np_thru').length), 0)
    if (!elsewhere && allPads === list.length) { changes.push({ id: 'rename:' + n, kind: 'rename', from: nameOf(n), to: want, pads: list.length }); renamed.add(n) }
  }
  // einzelne Pads in andere Netze
  const moves = new Map<string, { ref: string; num: string; from: string; fi: number; pi: number }[]>()
  for (const [n, m] of target) {
    if (renamed.has(n)) continue
    for (const [want, list] of m) {
      if (eq(want, nameOf(n)) || (!want && !n)) continue
      const l = moves.get(want) ?? []; l.push(...list.map(x => ({ ...x, from: nameOf(n) || '(ohne Netz)' }))); moves.set(want, l)
    }
  }
  for (const [want, list] of moves) {
    // Wandert das Kupfer mit? Nur, wenn es an keinem Pad hängt, das im alten Netz bleibt
    let copper: 'follows' | 'conflict' | 'none' = 'none'
    const moving = new Set(list.map(x => x.fi + ':' + x.pi))
    for (const x of list) {
      const c = copperAt(board, x.fi, x.pi)
      if (!c.tracks.length && !c.vias.length) continue
      const stays = c.pads.some(([gi, qi]) => !moving.has(gi + ':' + qi) && !special(board.footprints[gi], inSch) && (nl.pinNet.get(board.footprints[gi].ref + ':' + board.footprints[gi].pads[qi].num) ?? nameOf(board.footprints[gi].pads[qi].net)) !== want)
      copper = stays ? 'conflict' : copper === 'conflict' ? 'conflict' : 'follows'
    }
    changes.push({ id: 'pads:' + want, kind: 'pads', net: want || '(ohne Netz)', pads: list.map(({ ref, num, from }) => ({ ref, num, from })), copper })
  }
  const noPad = [...nl.pinNet.keys()].filter(k => { const [ref, num] = [k.slice(0, k.lastIndexOf(':')), k.slice(k.lastIndexOf(':') + 1)]; const f = board.footprints.find(g => g.ref === ref); return f && !f.pads.some(p => p.num === num) })
  if (noPad.length) notes.push(`Pins ohne passendes Pad im Footprint: ${noPad.slice(0, 12).join(', ')}${noPad.length > 12 ? ' …' : ''} – Footprint oder Pin-Nummern im Symbol prüfen.`)
  return { changes, notes }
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
  // 2) Entfernen
  const drop = new Set(plan.changes.filter(c => c.kind === 'remove' && on(c)).map(c => (c as { ref: string }).ref))
  if (drop.size) { b = { ...b, footprints: b.footprints.filter(f => !drop.has(f.ref)), models3d: b.models3d?.filter(m => !m.ref || !drop.has(m.ref)), edited: true }; applied += drop.size }
  // 3) Wert und Bauform zur Platine
  for (const c of plan.changes) {
    if (!on(c) || toSch(c)) continue
    if (c.kind === 'value') { b = { ...b, footprints: b.footprints.map(f => f.ref === c.ref ? { ...f, value: c.sch } : f), edited: true }; applied++ }
    if (c.kind === 'footprint') {
      const src = footprints.get(c.sch), i = b.footprints.findIndex(f => f.ref === c.ref)
      if (!src || i < 0) { notes.push(`${c.ref}: Footprint ${c.sch} nicht gefunden – Bauform nicht getauscht.`); continue }
      // neue Bauform an derselben Stelle, gleiche Drehung und Seite; die Netze aus dem Schaltplan setzt Schritt 5
      b = swapFootprint(b, c.ref, c.sch, src); applied++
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
  // 5) Netze: Umbenennen behält das Kupfer, Pad-Wechsel nimmt angehängtes Kupfer mit
  let nets = b.nets.slice()
  for (const c of plan.changes) if (c.kind === 'rename' && on(c)) {
    const i = nets.findIndex(n => n === c.from)
    const clash = nets.findIndex((n, k) => k > 0 && k !== i && n.toUpperCase() === c.to.toUpperCase())
    if (i > 0 && clash < 0) { nets[i] = c.to; applied++ }
    else if (i > 0) { // Zielname gibt es schon (ohne Pads): auf dieses Netz zusammenführen
      b = { ...b, tracks: b.tracks.map(t => t.net === i ? { ...t, net: clash } : t), vias: b.vias.map(v => v.net === i ? { ...v, net: clash } : v), zones: b.zones.map(z => z.net === i ? { ...z, net: clash } : z), pours: b.pours?.map(p => p.net === i ? { ...p, net: clash } : p), footprints: b.footprints.map(f => ({ ...f, pads: f.pads.map(p => p.net === i ? { ...p, net: clash } : p) })) }
      applied++
    }
    // Netzfarbe und Netzstrom wandern mit dem Namen
    if (i > 0 && b.rules) b = { ...b, rules: renameNetKeys(b.rules, c.from, c.to) }
  }
  b = { ...b, nets }
  const netIdx = (name: string) => { if (!name || name === '(ohne Netz)') return 0; let i = nets.findIndex((n, k) => k > 0 && n.toUpperCase() === name.toUpperCase()); if (i < 0) { i = nets.length; nets = [...nets, name]; b = { ...b, nets } } return i }
  const padSel = new Set<string>(), padOnly = new Map<string, number>()
  for (const c of plan.changes) {
    if (c.kind === 'pads' && on(c)) { const n = netIdx(c.net); for (const p of c.pads) { padSel.add(p.ref + ':' + p.num); padOnly.set(p.ref + ':' + p.num, n) } applied++ }
  }
  // neu gesetzte Bauteile und getauschte Bauformen bekommen alle ihre Netze
  const fresh = new Set([...placed, ...plan.changes.filter(c => c.kind === 'footprint' && on(c) && !toSch(c)).map(c => (c as { ref: string }).ref)])
  for (const f of b.footprints) if (fresh.has(f.ref)) for (const p of f.pads) { const want = nl.pinNet.get(f.ref + ':' + p.num); if (want !== undefined) padOnly.set(f.ref + ':' + p.num, netIdx(want)) }
  // Kupfer mitnehmen (vor dem Umsetzen der Pads ermitteln); Prüfpunkte am wandernden Kupfer ziehen mit
  const moveTracks = new Map<number, number>(), moveVias = new Map<number, number>(), follow = new Map<string, number>()
  const inSch = new Set(nl.parts.map(p => p.ref))
  b.footprints.forEach((f, fi) => f.pads.forEach((p, pi) => {
    const k = f.ref + ':' + p.num
    if (!padSel.has(k)) return
    const to = padOnly.get(k)!
    if (p.net === to || !p.net) return
    const c = copperAt(b, fi, pi)
    const stays = c.pads.some(([gi, qi]) => { const g = b.footprints[gi], q = g.pads[qi], kk = g.ref + ':' + q.num; return !special(g, inSch) && (padOnly.get(kk) ?? q.net) !== to })
    if (stays) { if (c.tracks.length) notes.push(`${k}: Leiterbahn verbindet jetzt ${b.nets[p.net]} und ${nets[to]} – in der Regelprüfung als Kurzschluss sichtbar, bitte neu führen.`); return }
    for (const t of c.tracks) moveTracks.set(t, to)
    for (const v of c.vias) moveVias.set(v, to)
    for (const [gi, qi] of c.pads) if (special(b.footprints[gi], inSch)) follow.set(gi + ':' + qi, to)
  }))
  // Prüfpunkte, die mitten auf einer wandernden Bahn sitzen (nicht an ihrem Ende), ziehen ebenso mit
  if (moveTracks.size) b.footprints.forEach((f, fi) => {
    if (!special(f, inSch)) return
    f.pads.forEach((p, pi) => {
      if (p.type === 'np_thru' || !p.net || follow.has(fi + ':' + pi)) return
      for (const [k, to] of moveTracks) {
        const t = b.tracks[k]
        if (t.net === p.net && (p.type === 'thru' || p.layers.includes(t.layer)) && distToSegment(p.at, t.a, t.b) <= t.w / 2 + Math.min(p.size.x, p.size.y) / 2) { follow.set(fi + ':' + pi, to); break }
      }
    })
  })
  b = {
    ...b, nets,
    tracks: b.tracks.map((t, k) => moveTracks.has(k) ? { ...t, net: moveTracks.get(k)! } : t),
    vias: b.vias.map((v, k) => moveVias.has(k) ? { ...v, net: moveVias.get(k)! } : v),
    footprints: b.footprints.map((f, fi) => f.pads.some((p, pi) => padOnly.has(f.ref + ':' + p.num) || follow.has(fi + ':' + pi)) ? { ...f, pads: f.pads.map((p, pi) => { const n = padOnly.get(f.ref + ':' + p.num) ?? follow.get(fi + ':' + pi); return n === undefined || p.type === 'np_thru' ? p : { ...p, net: n } }) } : f),
    edited: true
  }
  return { board: b, schematic: s, applied, placed, notes }
}
