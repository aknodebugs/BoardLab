// Netze der Platine an den Schaltplan angleichen – gemeinsam für die Änderungsliste (eco.ts), die direkte Übernahme
// (toBoard.ts) und das Nummerieren (annotate.ts).
// Grundsatz: Ein Netz der Platine ist zuerst sein Kupfer, dann sein Name. Wollen alle Anschlüsse eines Netzes denselben
// anderen Namen, wird umbenannt und das Kupfer bleibt – auch im Tausch und im Ring (A → B, B → A). Sonst wechseln einzelne
// Pads; Leiterbahnen, Vias und Flächen folgen ihren Pads. Wollen die Pads eines Stücks in verschiedene Netze, gilt die Mehrheit
// (bei Gleichstand bleibt es im alten Netz), und der Hinweis nennt die Stelle. Zwei Netze werden nie stillschweigend verbunden.
import type { Board, Footprint, Vec2 } from '../model'
import { isFiducial, isPin, isTestPoint } from '../model'
import { pointInPoly } from '../geom'
import { analyzeCopper, type Owner } from '../edit/copper'
import { netRules, type DesignRules } from '../rules'
import type { Netlist } from './schematic'

const U = (s: string) => s.toUpperCase()
/** Prüfpunkt oder Passermarke, die nur auf der Platine steht: hängt am Kupfer und zieht mit, statt mitzureden */
export const isFollower = (f: Footprint, inSch: { has(ref: string): boolean }) => !inSch.has(f.ref) && (isTestPoint(f) || isFiducial(f))

export interface PlanPad { fi: number; pi: number; ref: string; num: string; from: string; net: number }
export interface NetPlan {
  /** Platinennetz → neuer Name: alle Anschlüsse wollen dasselbe, das Kupfer behält sein Netz */
  renames: { net: number; from: string; to: string; pads: number }[]
  /** Pads, die einzeln in ein anderes Netz wechseln, je Zielname („" = offen) */
  moves: Map<string, PlanPad[]>
  /** Platinennetze, die ganz in einem anderen aufgehen → Zielname */
  merged: Map<number, string>
  /** Umbenennungen, die nur zusammen gehen (Tausch, Ring) */
  rings: number[][]
  notes: string[]
}
const some = (a: string[], max = 6) => a.slice(0, max).join(', ') + (a.length > max ? ` und ${a.length - max} weitere` : '')

/** Name → Netz der Platine: genaue Schreibweise vor gleichem Namen in anderer Groß-/Kleinschreibung; −1 = gibt es nicht. */
function homes(nets: string[]): (name: string) => number {
  const exact = new Map<string, number>(), loose = new Map<string, number>()
  nets.forEach((n, i) => { if (!i || !n) return; if (!exact.has(n)) exact.set(n, i); if (!loose.has(U(n))) loose.set(U(n), i) })
  return name => name ? exact.get(name) ?? loose.get(U(name)) ?? -1 : 0
}

/** Was an den Netzen der Platine zu ändern ist, damit jeder Pad am Netz seines Pins hängt. */
export function netPlan(board: Board, nl: Netlist): NetPlan {
  const inSch = new Set(nl.parts.map(p => p.ref)), home = homes(board.nets), wanted = new Set([...nl.pinNet.values()].filter(Boolean).map(U))
  // Anschlüsse je Platinennetz: nach Zielname, dazu solche, die der Schaltplan nicht kennt
  const wish = new Map<number, Map<string, PlanPad[]>>(), extra = new Map<number, PlanPad[]>()
  board.footprints.forEach((f, fi) => {
    const follow = isFollower(f, inSch)
    f.pads.forEach((p, pi) => {
      if (p.type === 'np_thru') return
      const want = inSch.has(f.ref) ? nl.pinNet.get(f.ref + ':' + p.num) : undefined
      const e: PlanPad = { fi, pi, ref: f.ref, num: p.num, from: board.nets[p.net] ?? '', net: p.net }
      if (want === undefined) { if (p.net && !follow && isPin(p)) { const l = extra.get(p.net); if (l) l.push(e); else extra.set(p.net, [e]) } return }
      const m = wish.get(p.net) ?? new Map<string, PlanPad[]>(); const l = m.get(want); if (l) l.push(e); else m.set(want, [e]); wish.set(p.net, m)
    })
  })
  // Netze, deren Schaltplan-Anschlüsse alle denselben anderen Namen wollen. Unbekannte Anschlüsse (Befestigungsloch,
  // Bauteil nur auf der Platine) ziehen mit, solange sie nicht in der Überzahl sind
  const cand = new Map<number, { to: string; pads: number }>()
  for (const [n, m] of wish) {
    if (!n || m.size !== 1) continue
    const [to, l] = [...m][0], ex = extra.get(n)?.length ?? 0
    if (to && home(to) !== n && l.length >= ex) cand.set(n, { to, pads: l.length + ex })
  }
  const hasPins = (n: number) => wish.has(n) || extra.has(n)
  // Umbenennen geht, wenn der Name frei ist oder frei wird; sonst (oder als Zweiter mit demselben Ziel) geht das Netz im anderen auf
  const first = new Map<string, number>()
  for (const [n, c] of cand) {
    const j = home(c.to)
    if (j > 0 && !cand.has(j) && hasPins(j)) continue
    const k = U(c.to), o = first.get(k)
    if (o === undefined || cand.get(o)!.pads < c.pads) first.set(k, n)
  }
  const rename = new Set(first.values()), renames: NetPlan['renames'] = [], merged = new Map<number, string>(), notes: string[] = []
  const named = (e: PlanPad[]) => some(e.map(x => `${x.ref || '?'}.${x.num || '?'}`))
  for (const [n, c] of [...cand].sort((a, b) => a[0] - b[0])) {
    const ex = extra.get(n) ?? []
    if (rename.has(n)) {
      renames.push({ net: n, from: board.nets[n] ?? '', to: c.to, pads: c.pads })
      const j = home(c.to)
      if (j > 0 && !cand.has(j) && hasCopper(board, j)) notes.push(`Unter dem Namen ${c.to} liegt auf der Platine schon Kupfer ohne Bauteilanschluss – es gehört danach zum selben Netz wie ${board.nets[n]}.`)
      if (ex.length) notes.push(`Mit ${board.nets[n]} → ${c.to} ziehen auch Anschlüsse mit, die der Schaltplan nicht kennt: ${named(ex)}.`)
    } else {
      merged.set(n, c.to)
      const j = first.get(U(c.to)), other = j !== undefined ? board.nets[j] : board.nets[home(c.to)]
      notes.push(`Platinennetz ${board.nets[n]} geht ganz in ${other} auf: Im Schaltplan ist das ein Netz${c.to === other ? '' : ` (${c.to})`}.`)
    }
  }
  // Ringe: jeder Name wird erst frei, wenn der Nächste seinen abgibt
  const rings: number[][] = [], seen = new Set<number>()
  for (const r of renames) {
    const way: number[] = []
    let n = r.net
    while (rename.has(n) && !seen.has(n)) { seen.add(n); way.push(n); n = home(cand.get(n)!.to) }
    const i = way.indexOf(n)
    if (i >= 0) rings.push(way.slice(i))
  }
  for (const r of rings) notes.push(`${r.map(n => board.nets[n]).join(', ')} tauschen ihre Namen (${[...r, r[0]].map(n => board.nets[n]).join(' → ')}). Das geht nur zusammen: Kupfer und Flächen bleiben, wo sie sind; Netzklasse, Strom und Farbe gelten weiter für den Namen.`)
  // Was übrig bleibt: einzelne Pads
  const moves: NetPlan['moves'] = new Map()
  for (const [n, m] of wish) {
    if (rename.has(n)) continue
    for (const [want, l] of m) {
      if (want ? home(want) === n : !n) continue
      // offener Pin, der auf der Platine allein in seinem Netz liegt (z. B. „unconnected-(U1-Pad3)"): elektrisch dasselbe
      if (!want && m.size === 1 && !extra.has(n) && !wanted.has(U(board.nets[n] ?? '')) && l.every(x => x.ref === l[0].ref && x.num === l[0].num)) continue
      moves.set(want, [...(moves.get(want) ?? []), ...l, ...(merged.has(n) ? extra.get(n) ?? [] : [])])
    }
  }
  return { renames, moves, merged, rings, notes }
}

export type CopperFate = 'follows' | 'conflict' | 'none'
export interface NetApplied {
  board: Board
  /** übernommene Umbenennungen (Netz) und Pad-Zeilen (Zielname) */
  renamed: Set<number>
  moved: Set<string>
  /** je Pad-Zeile: wandert Kupfer mit, hängt es noch an einem anderen Netz? */
  copper: Map<string, CopperFate>
  notes: string[]
  /** Netz für einen Namen aus dem Schaltplan, legt es bei Bedarf an; undefined = der Name ist noch von einem anderen Netz belegt */
  netFor(name: string): number | undefined
  /** Netznamen samt denen, die netFor inzwischen angelegt hat */
  nets(): string[]
}
export interface NetChoice { rename?: (net: number) => boolean; move?: (want: string) => boolean; /** Bauteile, die entfernt werden: ihre Pads halten kein Kupfer fest */ gone?: { has(ref: string): boolean } }

const OPEN = 'offen:' // Pads, die im Schaltplan offen sind, sind auch untereinander nicht verbunden
type Key = number | string

/** Netzplan anwenden. Alles wird aus dem alten Stand berechnet und auf einmal gesetzt – die Reihenfolge spielt keine Rolle. */
export function applyNetPlan(board: Board, nl: Netlist, plan: NetPlan, sel: NetChoice = {}): NetApplied {
  const home = homes(board.nets), notes: string[] = [], inSch = new Set(nl.parts.map(p => p.ref))
  const byNet = new Map(plan.renames.map(r => [r.net, r])), byTo = new Map(plan.renames.map(r => [U(r.to), r]))
  const R = new Set(plan.renames.filter(r => sel.rename?.(r.net) ?? true).map(r => r.net)), M = new Set([...plan.moves.keys()].filter(w => sel.move?.(w) ?? true))
  const pinned = new Set<number>()
  for (const f of board.footprints) if (!isFollower(f, inSch)) for (const p of f.pads) if (isPin(p) && p.net) pinned.add(p.net)
  // Welche Zeilen gehen bei dieser Auswahl? Ein Name darf nur vergeben werden, wenn das alte Netz ihn auch abgibt
  const holder = (name: string, self = -1) => { const j = home(name); return j <= 0 || j === self || R.has(j) || !pinned.has(j) || (plan.merged.has(j) && M.has(plan.merged.get(j)!)) ? -1 : j }
  const blocked = (want: string) => { if (!want || byTo.has(U(want))) return -1; const j = holder(want); return j > 0 && (byNet.has(j) || plan.merged.has(j)) ? j : -1 }
  for (let again = true; again;) {
    again = false
    for (const n of [...R]) { const r = byNet.get(n)!, j = holder(r.to, n); if (j > 0) { R.delete(n); again = true; notes.push(`${r.from} → ${r.to} nicht übernommen: Den Namen ${r.to} trägt noch ein anderes Netz, dessen Änderung abgewählt ist – sonst wären beide verbunden.`) } }
    for (const w of [...M]) { const j = blocked(w); if (j > 0) { M.delete(w); again = true; notes.push(`${some(plan.moves.get(w)!.map(p => `${p.ref}.${p.num}`))} → ${w} nicht übernommen: Den Namen ${w} trägt noch ein anderes Netz, dessen Änderung abgewählt ist – sonst wären beide verbunden.`) } }
  }
  // Platz je umbenanntem Netz: am alten Platz; gibt es den Namen schon an einem Platz, der leer wird, dorthin
  const slot = new Map<number, number>()
  for (const n of R) {
    let e = n
    const way = new Set([n])
    for (;;) { const j = home(byNet.get(e)!.to); if (j <= 0 || way.has(j)) { e = -1; break } if (!R.has(j)) break; way.add(j); e = j }
    const j = home(byNet.get(n)!.to)
    slot.set(n, e < 0 || j <= 0 ? n : j)
  }
  let nets = board.nets.map((n, i) => slot.get(i) === i ? byNet.get(i)!.to : n)
  const netFor = (name: string): number | undefined => {
    if (!name) return 0
    const r = byTo.get(U(name))
    if (r) return R.has(r.net) ? slot.get(r.net)! : r.net // abgewählt: gleiches Netz, nur noch der alte Name
    if (blocked(name) > 0) return undefined
    const j = homes(nets)(name)
    if (j > 0) return j
    nets = [...nets, name]
    return nets.length - 1
  }
  // Netze, die als Ganzes wechseln: alles darin zieht mit
  const whole = new Map(slot)
  for (const [n, to] of plan.merged) if (M.has(to)) whole.set(n, netFor(to)!)
  // einzelne Pads
  const padTo = new Map<string, Key>()
  for (const w of M) for (const p of plan.moves.get(w)!) if (!whole.has(p.net)) padTo.set(p.fi + ':' + p.pi, w ? netFor(w)! : OPEN + p.ref + '.' + p.num)
  const touched = new Set<number>()
  for (const w of M) for (const p of plan.moves.get(w)!) if (p.net && !whole.has(p.net)) touched.add(p.net)

  const tracks = new Map<number, number>(), vias = new Map<number, number>(), zones = new Map<number, number>(), pours = new Map<number, number>()
  const fate = new Map<string, CopperFate>() // je Pad
  const setFate = (k: string, f: CopperFate) => { if (fate.get(k) !== 'conflict') fate.set(k, f) }
  const nameOf = (k: Key) => typeof k === 'number' ? nets[k] || `Netz ${k}` : `${k.slice(OPEN.length)} (im Schaltplan offen)`
  for (const n of touched) {
    const c = netCopper(board, n)
    const key = (k: string): Key => padTo.get(k) ?? n
    const votes = (ks: Iterable<string>) => { const v = new Map<Key, number>(); for (const k of ks) { const f = board.footprints[+k.slice(0, k.indexOf(':'))]; if (!sel.gone?.has(f.ref) && !isFollower(f, inSch)) v.set(key(k), (v.get(key(k)) ?? 0) + 1) } return v }
    const most = (v: Map<Key, number>) => { let best: number | undefined, m = v.get(n) ?? 0; if (m) best = n; for (const [k, z] of v) if (typeof k === 'number' && z > m) { best = k; m = z } return best }
    const follow = (ks: Iterable<string>, to: number) => { for (const k of ks) if (isFollower(board.footprints[+k.slice(0, k.indexOf(':'))], inSch)) padTo.set(k, to) }
    // 1) Leiterbahnstücke zwischen den Pads
    const to: (number | undefined)[] = c.segs.map(s => {
      const v = votes(s.pads)
      if (!v.size) return undefined
      if (v.size === 1) { const [k] = v.keys(); for (const p of s.pads) if (padTo.has(p)) setFate(p, 'follows'); return typeof k === 'number' ? k : 0 }
      const stay = most(v) ?? n
      const moved = [...s.pads].filter(p => padTo.has(p) && !isFollower(board.footprints[+p.slice(0, p.indexOf(':'))], inSch))
      const label = (p: string) => { const [f, i] = p.split(':').map(Number); return `${board.footprints[f].ref}:${board.footprints[f].pads[i].num}` }
      for (const p of moved) setFate(p, 'conflict')
      notes.push(`${some([...new Set(moved.map(label))])}: Leiterbahn verbindet jetzt ${some([...new Set([...v.keys()].map(nameOf))])} – in der Regelprüfung als Kurzschluss sichtbar, bitte neu führen.`)
      return stay
    })
    // 2) gegossene Flächen: ebenso mit der Mehrheit
    const area: (number | undefined)[] = c.pours.map(p => {
      const v = votes(p.pads)
      for (const s of p.segs) { const t = to[s]; if (t) v.set(t, (v.get(t) ?? 0) + Math.max(1, c.segs[s].pads.size)) }
      if (!v.size) return undefined
      const best = most(v)
      if (best === undefined || best === n) return n
      const rest = [...v].filter(([k]) => k !== best && typeof k === 'number')
      if (rest.length) notes.push(`Fläche ${board.nets[n]} auf ${board.pours![p.pour].layer} gehört jetzt zu ${nets[best]}; Anschlüsse in ${some(rest.map(([k]) => nameOf(k)))} hängen nicht mehr daran.`)
      for (const k of p.pads) if (padTo.get(k) === best) setFate(k, 'follows')
      return best
    })
    // 3) Kupfer ohne eigenen Pad (Verbindungsvias, zweite Fläche) folgt dem, woran es hängt
    for (let again = true; again;) {
      again = false
      c.pours.forEach((p, i) => { for (const s of p.segs) { if (to[s] === undefined && area[i] !== undefined) { to[s] = area[i]; again = true } else if (area[i] === undefined && to[s] !== undefined && to[s]) { area[i] = to[s]; again = true } } })
    }
    c.segs.forEach((s, i) => { const t = to[i]; if (t === undefined || t === n) return; for (const k of s.tracks) tracks.set(k, t); for (const k of s.vias) vias.set(k, t); for (const k of s.zones) zones.set(k, t); follow(s.pads, t) })
    c.pours.forEach((p, i) => { const t = area[i]; if (t === undefined || t === n) return; pours.set(p.pour, t); for (const k of p.zones) zones.set(k, t); follow([...p.pads].filter(k => !padTo.has(k)), t) })
  }

  const over = (net: number) => whole.get(net) ?? net
  const padNet = (fi: number, pi: number, net: number) => { const k = padTo.get(fi + ':' + pi); return k === undefined ? over(net) : typeof k === 'number' ? k : 0 }
  // Geht ein Netz in einem anderen auf, gilt an Flächen der größere der beiden eigenen Abstände
  const apart = (o: Record<number, number>) => { const r: Record<number, number> = {}; for (const [k, v] of Object.entries(o)) { const t = over(+k); r[t] = Math.max(r[t] ?? 0, v) } return r }
  const change = R.size > 0 || M.size > 0
  let b: Board = !change ? board : {
    ...board, nets,
    tracks: board.tracks.map((t, i) => { const n = tracks.get(i) ?? over(t.net); return n === t.net ? t : { ...t, net: n } }),
    vias: board.vias.map((v, i) => { const n = vias.get(i) ?? over(v.net); return n === v.net ? v : { ...v, net: n } }),
    zones: board.zones.map((z, i) => { const n = zones.get(i) ?? (z.pour !== undefined ? pours.get(z.pour) : undefined) ?? over(z.net); return n === z.net ? z : { ...z, net: n } }),
    ...(board.pours ? { pours: board.pours.map((p, i) => ({ ...p, net: pours.get(i) ?? over(p.net), ...(p.netClearance && whole.size ? { netClearance: apart(p.netClearance) } : {}) })) } : {}),
    footprints: board.footprints.map((f, fi) => f.pads.some((p, pi) => p.type !== 'np_thru' && padNet(fi, pi, p.net) !== p.net) ? { ...f, pads: f.pads.map((p, pi) => p.type === 'np_thru' ? p : { ...p, net: padNet(fi, pi, p.net) }) } : f),
    edited: true
  }
  // Einstellungen je Netzname
  const pairs = [...R].map(n => ({ from: byNet.get(n)!.from, to: byNet.get(n)!.to })).concat([...plan.merged].filter(([, to]) => M.has(to)).map(([n, to]) => ({ from: board.nets[n], to: nets[whole.get(n)!] })))
  if (pairs.length) { const r = moveNetSettings(board, b, pairs, 'name'); b = r.board; notes.push(...r.notes) }
  if (change) notes.push(...leftovers(board, b, nl, inSch, touched))
  const copper = new Map<string, CopperFate>()
  for (const [w, l] of plan.moves) {
    const fs = l.map(p => whole.has(p.net) ? (hasCopper(board, p.net) ? 'follows' : 'none') : fate.get(p.fi + ':' + p.pi) ?? 'none')
    copper.set(w, fs.includes('conflict') ? 'conflict' : fs.includes('follows') ? 'follows' : 'none')
  }
  return { board: b, renamed: R, moved: M, copper, notes, netFor, nets: () => nets }
}

const hasCopper = (b: Board, n: number) => b.tracks.some(t => t.net === n) || b.vias.some(v => v.net === n) || b.zones.some(z => z.net === n) || !!b.pours?.some(p => p.net === n)

/** Hinweise auf Netze, denen kein Bauteil mehr angehört, deren Kupfer aber noch da ist, und auf abgespaltene Netze ohne Netzklasse. */
function leftovers(old: Board, b: Board, nl: Netlist, inSch: Set<string>, touched: Set<number>): string[] {
  const out: string[] = [], pins = new Set<number>(), before = old.rules?.classes.length ? netRules(old) : null, now = before ? netRules(b) : null
  const from = new Map<number, Set<number>>()
  b.footprints.forEach((f, fi) => { if (!isFollower(f, inSch)) f.pads.forEach((p, pi) => { if (!isPin(p) || !p.net) return; pins.add(p.net); const o = old.footprints[fi].pads[pi].net; if (o && o !== p.net) from.set(p.net, (from.get(p.net) ?? new Set()).add(o)) }) })
  for (const n of touched) if (!pins.has(n)) {
    const t = b.tracks.filter(x => x.net === n).length, v = b.vias.filter(x => x.net === n).length, a = b.pours?.filter(x => x.net === n).length ?? 0
    const tp = b.footprints.filter(f => isFollower(f, inSch) && f.pads.some(p => p.net === n)).map(f => f.ref)
    const what = [t ? `${t} Leiterbahn${t > 1 ? 'en' : ''}` : '', v ? `${v} Via${v > 1 ? 's' : ''}` : '', a ? `${a} Fläche${a > 1 ? 'n' : ''}` : '', some(tp)].filter(Boolean)
    if (what.length) out.push(`Netz ${b.nets[n]} hat keinen Bauteilanschluss mehr, sein Kupfer liegt aber noch da: ${what.join(', ')}.`)
  }
  if (before && now) for (const [n, src] of from) if (n >= old.nets.length && !now[n].cls && src.size === 1) {
    const [o] = src
    if (before[o].cls) out.push(`${b.nets[n]} ist neu und kommt von ${old.nets[o]} (Netzklasse „${before[o].cls}"), hat aber selbst noch keine Netzklasse – Abstand und Breite unter „Regeln" prüfen.`)
  }
  return out
}

interface NetCopper {
  segs: { tracks: Set<number>; vias: Set<number>; zones: Set<number>; pads: Set<string> }[]
  pours: { pour: number; zones: Set<number>; segs: Set<number>; pads: Set<string> }[]
}
/**
 * Kupfer eines Netzes, wie es wirklich zusammenhängt (auch über T-Abzweige, Bögen und Lagen): Stücke aus Leiterbahnen, Vias
 * und fest gezeichneten Flächen, an den Pads getrennt. Gegossene Flächen (Pour) stehen für sich: Sie werden neu gefüllt und
 * halten dann von selbst Abstand, verbinden also nicht dauerhaft.
 */
function netCopper(board: Board, net: number, areas = true): NetCopper {
  const src = areas ? board : { ...board, zones: [], pours: undefined }
  const { owners, pairs } = analyzeCopper(src, 0, false, undefined, false, undefined, net)
  const parent = owners.map((_, i) => i), find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  const pourOf = (o: Owner) => o.kind === 'zone' ? src.zones[o.i].pour : undefined
  const kind = owners.map(o => o.kind === 'pad' ? 'pad' : pourOf(o) !== undefined ? 'pour' : 'seg')
  const touch = pairs.filter(p => p.gap <= 1e-3)
  for (const p of touch) if (kind[p.a] === 'seg' && kind[p.b] === 'seg') parent[find(p.a)] = find(p.b)
  owners.forEach((o, i) => { if (o.link !== undefined && kind[i] === 'seg') parent[find(i)] = find(o.link) })
  const segs: NetCopper['segs'] = [], at = new Map<number, number>()
  const seg = (i: number) => { const r = find(i); let k = at.get(r); if (k === undefined) { k = segs.length; at.set(r, k); segs.push({ tracks: new Set(), vias: new Set(), zones: new Set(), pads: new Set() }) } return k }
  owners.forEach((o, i) => { if (kind[i] !== 'seg') return; const s = segs[seg(i)]; (o.kind === 'track' ? s.tracks : o.kind === 'via' ? s.vias : s.zones).add(o.i) })
  const pours: NetCopper['pours'] = [], pourAt = new Map<number, number>()
  const pour = (k: number) => { let i = pourAt.get(k); if (i === undefined) { i = pours.length; pourAt.set(k, i); pours.push({ pour: k, zones: new Set(), segs: new Set(), pads: new Set() }) } return pours[i] }
  owners.forEach((o, i) => { if (kind[i] === 'pour') pour(pourOf(o)!).zones.add(o.i) })
  const padKey = (o: Owner) => o.i + ':' + o.j
  for (const { a, b } of touch) for (const [x, y] of [[a, b], [b, a]]) {
    if (kind[x] === 'seg' && kind[y] === 'pad') segs[seg(x)].pads.add(padKey(owners[y]))
    if (kind[x] === 'pour' && kind[y] === 'pad') pour(pourOf(owners[x])!).pads.add(padKey(owners[y]))
    if (kind[x] === 'pour' && kind[y] === 'seg') pour(pourOf(owners[x])!).segs.add(seg(y))
  }
  // noch nicht gefüllte Fläche: Was in ihrem Umriss liegt, würde sie anschließen
  src.pours?.forEach((p, k) => {
    if (p.net !== net || pourAt.has(k)) return
    const l = board.copperLayers.indexOf(p.layer), e = pour(k), inside = (q: Vec2) => pointInPoly(q.x, q.y, p.outline)
    owners.forEach((o, i) => { if (o.layers.includes(l) && o.pts.some(inside)) { if (kind[i] === 'pad') e.pads.add(padKey(o)); else if (kind[i] === 'seg') e.segs.add(seg(i)) } })
  })
  return { segs, pours }
}

/** Zahl der Leiterbahnen und Vias, die an den Pads eines Bauteils hängen (auch über Abzweige und andere Bahnen). */
export function copperCount(board: Board, fi: number): number {
  const f = board.footprints[fi]
  if (!f) return 0
  let count = 0
  for (const n of new Set(f.pads.map(p => p.net))) if (n) for (const s of netCopper(board, n, false).segs) if ([...s.pads].some(k => k.startsWith(fi + ':'))) count += s.tracks.size + s.vias.size
  return count
}

const plain = (n: string) => n.replace(/^\//, '').toLowerCase()
/**
 * Einstellungen, die am Netznamen hängen, nachziehen: Netzklassen, Längengruppen, Differenzpaare, Netzstrom, Netzfarbe,
 * Soll/Ist-Prüfungen, eingetragene Spannungen. how = 'net': Der Name ist nur ein Etikett (beim Nummerieren), alles geht mit dem Netz.
 * how = 'name': Der Name trägt die Bedeutung (Schaltplan geändert). Gibt es den alten Namen weiter (Tausch), behält er seine
 * Einstellungen; ein neuer Name übernimmt sie, ein schon vorhandener nur, was ihm fehlt.
 */
export function moveNetSettings(old: Board, b: Board, pairs: { from: string; to: string }[], how: 'net' | 'name'): { board: Board; notes: string[] } {
  const notes: string[] = [], had = new Set(old.nets.slice(1).filter(Boolean).map(plain))
  const live = new Set<number>()
  if (how === 'name') { for (const x of [...b.tracks, ...b.vias, ...b.zones, ...(b.pours ?? [])]) live.add(x.net); for (const f of b.footprints) for (const p of f.pads) live.add(p.net) }
  const stays = new Set([...live].filter(i => i > 0).map(i => plain(b.nets[i] ?? '')))
  const to = new Map(pairs.filter(p => plain(p.from) !== plain(p.to)).map(p => [plain(p.from), p.to]))
  if (!to.size) return { board: b, notes }
  const keep = (n: string) => how === 'name' && stays.has(plain(n))              // der alte Name lebt weiter
  const fresh = (n: string) => how === 'net' || !had.has(plain(n))               // der neue Name war noch nicht vergeben
  // ein Name an seiner Stelle (Differenzpaar, Prüfung)
  const one = (n: string) => { const t = to.get(plain(n)); return t === undefined || keep(n) ? n : t }
  const uniq = (l: string[]) => { const seen = new Set<string>(); return l.filter(n => !seen.has(plain(n)) && !!seen.add(plain(n))) }
  const list = (l: string[]) => uniq(l.flatMap(n => { const t = to.get(plain(n)); return t === undefined ? [n] : !keep(n) ? [t] : fresh(t) ? [n, t] : [n] }))
  const rules = b.rules
  let next: DesignRules | undefined = rules
  if (rules) {
    const before = netRules(old, rules), clsOf = (n: string) => { const i = old.nets.findIndex((x, k) => k > 0 && plain(x) === plain(n)); return i > 0 ? before[i].cls : '' }
    const adopt = (n: string, t: string) => fresh(t) || (!keep(n) && !clsOf(t))
    const classes = rules.classes.map(c => ({ ...c, nets: uniq(c.nets.flatMap(n => {
      const t = to.get(plain(n)); if (t === undefined) return [n]
      const l = keep(n) ? [n] : []
      return adopt(n, t) ? [...l, t] : l
    })) }))
    // über ein Muster (z. B. D*) zugeordnet: der neue Name passt womöglich nicht mehr darauf
    const cur = netRules({ ...b, rules: undefined }, { ...rules, classes })
    for (const p of pairs) {
      const c = clsOf(p.from), t = clsOf(p.to), i = b.nets.findIndex((x, k) => k > 0 && plain(x) === plain(p.to))
      if (c && i > 0 && !cur[i].cls && adopt(p.from, p.to)) { const k = classes.find(x => x.name === c)!; k.nets = [...k.nets, p.to] }
      if (how === 'name' && !keep(p.from) && c && t && c !== t) notes.push(`${p.from} (Netzklasse „${c}") geht in ${p.to} (Netzklasse „${t}") auf – es gilt „${t}", bitte prüfen.`)
    }
    const keyed = <T,>(o: Record<string, T> | undefined, bare: boolean, both?: (a: T, b: T) => T) => {
      if (!o) return o
      const r: Record<string, T> = {}, put = (k: string, v: T) => { const h = Object.keys(r).find(x => plain(x) === plain(k)); r[h ?? k] = h !== undefined && both ? both(r[h], v) : v }
      const moved: [string, T][] = []
      for (const [k, v] of Object.entries(o)) { const t = to.get(plain(k)); if (t !== undefined && (!keep(k) || fresh(t))) moved.push([bare ? t.replace(/^\//, '') : t, v]); if (t === undefined || keep(k)) put(k, v) }
      for (const [k, v] of moved) if (!Object.keys(r).some(x => plain(x) === plain(k)) || both) put(k, v)
      return r
    }
    next = {
      ...rules, classes,
      // fallen zwei Netze zusammen, gilt der größere Strom
      ...(rules.netCurrent ? { netCurrent: keyed(rules.netCurrent, false, Math.max) } : {}),
      ...(rules.netColors ? { netColors: keyed(rules.netColors, true) } : {}),
      ...(rules.lengthGroups ? { lengthGroups: rules.lengthGroups.map(g => ({ ...g, nets: list(g.nets) })) } : {}),
      ...(rules.diffPairs ? { diffPairs: rules.diffPairs.map(p => ({ ...p, p: one(p.p), n: one(p.n) })) } : {})
    }
  }
  const checks = b.checks?.map(c => c.target.kind === 'net' && one(c.target.net) !== c.target.net ? { ...c, target: { ...c.target, net: one(c.target.net) } } : c)
  // eingetragene Spannungen: Der neue Name bekommt sie, wenn er selbst keine hat
  const volts = b.netVolts && Object.entries(b.netVolts), set = volts && Object.fromEntries([...volts.filter(([k]) => !to.has(plain(k)) || keep(k)), ...volts.flatMap(([k, v]) => { const t = to.get(plain(k)); return t !== undefined && (!keep(k) || fresh(t)) && !volts.some(([x]) => plain(x) === plain(t) && !to.has(plain(x))) ? [[t, v] as const] : [] })])
  // Angaben an den Steckern wandern mit dem Namen; „=Netz“ ist die Vorgabe für eine ganze Schiene, „#T1“ hängt am Bauteil
  const plugs = b.plugs && Object.fromEntries(Object.entries(b.plugs).map(([k, v]) => { const eq = k.startsWith('='), n = eq ? k.slice(1) : k, t = k.startsWith('#') || keep(n) ? undefined : to.get(plain(n)); return [t === undefined ? k : (eq ? '=' : '') + t, v] }))
  return { board: { ...b, ...(plugs ? { plugs } : {}), ...(next ? { rules: next } : {}), ...(checks ? { checks } : {}), ...(set ? { netVolts: set } : {}) }, notes }
}
