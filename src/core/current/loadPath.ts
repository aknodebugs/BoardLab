// Welches Kupfer eines Netzes führt den Laststrom? Der eingetragene Strom fließt zwischen Klemme, Schalter, Spule und Messwiderstand. Messleitungen,
// Gate-Ansteuerung, Anzeigen und Stützkondensatoren hängen am selben Netz und führen fast nichts: Sie am vollen Strom zu messen, wäre falsch.
// Gerechnet wird am Kupfer: Ein Stück liegt im Laststromweg, wenn es auf einem Weg zwischen zwei verschiedenen Lastanschlüssen liegt. Im Zweifel
// gilt ein Anschluss als Last, damit nichts Echtes verschwindet.
import type { Board, Footprint, Pad } from '../model'
import { isPin } from '../model'
import { analyzeCopper } from '../edit/copper'
import { pointInPoly } from '../geom'
import { padArea } from '../export/paste'
import { ohmOf } from '../parts/resolve'
import { padRoles } from '../review/voltages'

export interface LoadPath { tracks: Set<number>; vias: Set<number>; /** Schlüssel: Teil.Pad */ pads: Set<string> }
const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const GATE = /^(G|GATE|B|BASE)\d?$/, DRIVES = /^(G[HL][A-C1-4]?|[HL]O[A-C1-4]?|[HL]G(ATE)?\d?|DR[HL]|TG|BG|[UL]GATE\d?|H?S?GATE)$/
/** Eingänge, die nur messen oder bezogen auf den Schaltknoten treiben */
const SENSES = /^(SH|SP|SN|SL|HS|VS|ISEN(SE)?|SENSE|CS|CSP|CSN|RS|IS|KELVIN|FB|EN|PG|VDRAIN|BST|BOOT|VB)[A-D0-9PN+-]*$/
const CLAMP = /TVS|ESD|SMAJ|SMBJ|SMCJ|SMF\d|SM8S|P6KE|1\.5KE|5KP|PESD|USBLC|SRV05|ZENER|BZ[TXV]|MMSZ|1SMA|1N47/i

/** Kleinsignaltransistoren schalten Gates und Anzeigen, nicht die Last */
const SMALL_BJT = /MMBT|PMBT|BC8[0-9]{2}|2N[23]\d{3}|DT[AC]\d|S8[05]50|SS8[05]50|MMUN/i

/** Dauerstrom kleiner Dioden aus dem Namen (A); alles andere gilt als groß genug */
export const smallDiode = (f: Footprint) => /^(1N4148|1N914|LL4148|BA[VSTLW]\d|RB\d|SD103)/i.test(f.value) ? 0.3 : +(/^(?:ES|US|RS|SS|SK|S|MUR|SM|B)(\d)[A-Z\d]{1,3}(?!\d)/i.exec(f.value)?.[1] ?? 1e9)
/** Treiber: Ein Anschluss führt direkt oder über einen Widerstand an das Gate eines MOSFETs. Sein Versorgungs- und Masseanschluss trägt nur den Gatestrom */
function drivers(board: Board): Set<Footprint> {
  const had = driverMemo.get(board); if (had) return had
  const gates = new Set<number>(), out = new Set<Footprint>(), isGate = (f: Footprint, p: Pad) => /^(Q|T|M)$/.test(prefix(f)) && /^(G|GATE)\d?$/.test((padRoles(board, f).get(p.num) ?? '').toUpperCase())
  for (const f of board.footprints) for (const p of f.pads) if (p.net && isGate(f, p)) gates.add(p.net)
  const near = new Set(gates), busy = (n: number) => board.footprints.filter(f => f.pads.some(p => p.net === n)).length > 7 // eine Schiene mit Pull-up zum Gate ist kein Treiberausgang
  for (const f of board.footprints) if (/^R/.test(prefix(f))) { const n = [...new Set(f.pads.map(p => p.net).filter(Boolean))]; if (n.length === 2 && (ohmOf(f) ?? 1e9) <= 1000) { if (gates.has(n[0]) && !busy(n[1])) near.add(n[1]); if (gates.has(n[1]) && !busy(n[0])) near.add(n[0]) } }
  for (const f of board.footprints) if (/^(U|IC|Q|T)$/.test(prefix(f)) && f.pads.some(p => p.net && near.has(p.net) && !isGate(f, p)) && !f.pads.some(p => isGate(f, p))) out.add(f)
  driverMemo.set(board, out); return out
}
const driverMemo = new WeakMap<Board, Set<Footprint>>()
/** Ab diesem Netzstrom (A) sind Klemmen im Raster bis 5,08 mm Nebenanschlüsse: Mehr als etwa 24 A trägt ihr Kontakt nicht (Richtwert) */
const BIG_NET = 60
const finePitch = (f: Footprint) => { const l = f.pads.filter(p => p.type === 'thru'); return l.length > 1 && l.length <= 4 && Math.min(...l.slice(1).map(p => Math.hypot(p.at.x - l[0].at.x, p.at.y - l[0].at.y))) <= 5.1 }

/** Trägt dieses Pad den Laststrom seines Netzes? amps = Strom des Netzes: Wer davon nicht einmal ein Zehntel verträgt, liegt an einem Abzweig */
function carries(board: Board, f: Footprint, roles: Map<string, string>, p: Pad, amps = 0): boolean {
  if (f.dnp) return false
  const k = prefix(f), r = (roles.get(p.num) ?? '').toUpperCase().replace(/~\{|\}|[\s_]/g, '')
  if (/^(TP|H|MH|FID|LED|LD|Y|X|LOGO)$/.test(k)) return false
  if (/^R[A-Z]?$/.test(k)) { const o = ohmOf(f); return o === undefined || o <= 1 }
  // Eine Lötfläche trägt etwa 5 A je mm² (Richtwert): Reicht sie nicht für ein Zehntel des Netzstroms, ist es ein Nebenverbraucher
  if (p.type === 'smd' && amps > 0 && 5 * f.pads.filter(q => q.net === p.net).reduce((s, q) => s + padArea(q), 0) < amps / 10) return false
  // Auch der Elko führt nur den Wechselanteil, nicht den Dauerstrom des Netzes
  if (k === 'C') return false
  if (/^(D|CR|ZD|VR)$/.test(k)) return !CLAMP.test(`${f.value} ${f.lib}`) && smallDiode(f) >= amps / 10
  if (/^(Q|T|M)$/.test(k)) return !SMALL_BJT.test(f.value) && !GATE.test(r) && p.num.toUpperCase() !== 'G' && !drivers(board).has(f)
  if (/^(U|IC)$/.test(k)) return ![...roles.values()].some(n => DRIVES.test(n.toUpperCase().replace(/~\{|\}|[\s_]/g, ''))) && !SENSES.test(r) && !drivers(board).has(f)
  if (/^(J|P|CN|X[A-Z]?|K)$/.test(k) && amps > BIG_NET && finePitch(f)) return false
  return true
}

const kept = new WeakMap<Board, Map<string, Map<number, LoadPath>>>()
/** Laststromweg je Netz; fehlt ein Netz, gibt es dort keine zwei Lastanschlüsse und alles gilt als Weg */
export function loadPaths(board: Board, nets: ReadonlySet<number>, amps?: ReadonlyMap<number, { current: number }>): Map<number, LoadPath> {
  const key = [...nets].sort((a, b) => a - b).map(n => `${n}:${amps?.get(n)?.current ?? 0}`).join(), had = kept.get(board)?.get(key); if (had) return had
  const out = new Map<number, LoadPath>(), pins = new Map<number, { f: number; p: number; load: boolean }[]>()
  board.footprints.forEach((f, i) => {
    if (!f.pads.some(p => nets.has(p.net))) return
    const roles = padRoles(board, f); f.pads.forEach((p, j) => { if (nets.has(p.net) && isPin(p)) pins.set(p.net, [...(pins.get(p.net) ?? []), { f: i, p: j, load: carries(board, f, roles, p, amps?.get(p.net)?.current) }]) })
  })
  const nice = [...nets].filter(n => { const l = pins.get(n) ?? []; return l.some(x => !x.load) && new Set(l.filter(x => x.load).map(x => x.f)).size > 1 })
  for (const net of nice) {
    const cu = analyzeCopper(board, 0.01, false, undefined, false, undefined, net), n = cu.owners.length, load = new Map(pins.get(net)!.filter(x => x.load).map(x => [`${x.f}.${x.p}`, x.f]))
    // Knoten: Kupferteile, dann je Bauteil mit Lastanschluss einer, zuletzt die gemeinsame Quelle. Wer mit ihr auf einem Kreis liegt, liegt zwischen zwei Lasten
    const parts = [...new Set(load.values())], src = n + parts.length, adj: number[][] = Array.from({ length: src + 1 }, () => []), join = (a: number, b: number) => { adj[a].push(b); adj[b].push(a) }
    for (const p of cu.pairs) if (p.gap <= 1e-3 && cu.owners[p.a].net === net && cu.owners[p.b].net === net) join(p.a, p.b)
    cu.owners.forEach((o, i) => { if (o.link !== undefined) join(i, o.link); if (o.kind === 'pad') { const f = load.get(`${o.i}.${o.j}`); if (f !== undefined) join(i, n + parts.indexOf(f)) } })
    // Hängen die Lasten nicht alle zusammen, ist das Netz nicht fertig verlegt: Dann gilt alles als Weg
    if (parts.length > 1 && !joined(adj, n, parts.length)) continue
    parts.forEach((_, i) => join(n + i, src))
    const on = onCycleWith(adj, src), path: LoadPath = { tracks: new Set(), vias: new Set(), pads: new Set() }
    // Eine Insel ohne Verbindung zu zwei Lasten (noch nicht verlegt) lässt sich nicht beurteilen
    if (![...on].some(i => i < n)) continue
    // Liegt ein Stück nur neben einer Stelle, an der seine Nachbarn sich schon selbst berühren (Bahn im Pad, das in der Fläche liegt), führt es nichts
    const beside = (i: number) => { const l = [...new Set(adj[i])].filter(j => on.has(j) && j !== i); return l.length < 2 || l.every((a, x) => l.every((b, y) => y <= x || adj[a].includes(b))) }
    cu.owners.forEach((o, i) => { if (!on.has(i) || o.kind === 'track' && beside(i)) return; if (o.kind === 'track') path.tracks.add(o.i); else if (o.kind === 'via') path.vias.add(o.i); else if (o.kind === 'pad') path.pads.add(`${board.footprints[o.i].ref}.${board.footprints[o.i].pads[o.j].num}`) })
    out.set(net, path)
  }
  const m = kept.get(board) ?? new Map<string, Map<number, LoadPath>>(); m.set(key, out); kept.set(board, m)
  return out
}

/** Sind die Knoten from bis from+count−1 untereinander verbunden? */
function joined(adj: number[][], from: number, count: number): boolean {
  const seen = new Set([from]); for (const v of seen) for (const w of adj[v]) seen.add(w)
  for (let i = 1; i < count; i++) if (!seen.has(from + i)) return false
  return true
}

/**
 * Dünne Stücke (Bahnen oder Vias), neben denen anderes Kupfer dieselben Lastanschlüsse verbindet: Nimmt man alle zugleich weg, hängen die Lasten
 * weiter zusammen. Durch so ein Stück muss der Strom nicht, es ist kein Nadelöhr. Bleibt eine Lücke, zählen alle dünnen Stücke auf einem Weg hinüber.
 * across: Leistungsflächen (Pour.firm), die ein dünnes Stück der Länge nach begleiten und dort schon mitgemessen sind. Sie gelten so wenig wie das Stück selbst als Umweg.
 */
export function bypassed(board: Board, net: number, thin: ReadonlySet<number>, kind: 'track' | 'via', amps = 0, across = false): Set<number> {
  const out = new Set<number>(); if (!thin.size) return out
  // Ohne zwei bekannte Lastanschlüsse gibt es keinen Weg zu beurteilen: Dann gilt jedes Stück
  if (board.footprints.filter(f => f.pads.some(p => p.net === net && isPin(p) && carries(board, f, padRoles(board, f), p, amps))).length < 2) return out
  const cu = analyzeCopper(board, 0.01, false, undefined, false, undefined, net), n = cu.owners.length, adj: number[][] = Array.from({ length: n }, () => [])
  for (const p of cu.pairs) if (p.gap <= 1e-3 && cu.owners[p.a].net === net && cu.owners[p.b].net === net) { adj[p.a].push(p.b); adj[p.b].push(p.a) }
  cu.owners.forEach((o, i) => { if (o.link !== undefined) { adj[i].push(o.link); adj[o.link].push(i) } })
  const mid = across && kind === 'track' ? [...thin].map(i => board.tracks[i]).map(t => ({ layer: t.layer, x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 })) : []
  const along = (o: (typeof cu.owners)[number]) => { const z0 = o.kind === 'zone' && mid.length ? board.zones[o.i] : undefined, z = z0?.pour !== undefined && board.pours?.[z0.pour]?.firm ? z0 : undefined, q = z?.polys[o.j ?? 0]; return !!z && !!q && mid.some(m => m.layer === z.layer && pointInPoly(m.x, m.y, q) && !z.holes?.[o.j ?? 0]?.some(h => pointInPoly(m.x, m.y, h))) }
  const own = cu.owners.map(o => o.kind === kind && o.net === net && thin.has(o.i)), slim = cu.owners.map((o, i) => own[i] || o.net === net && along(o)), comp = new Int32Array(n).fill(-1), load: boolean[] = []; let c = 0
  // Zusammenhängende Stücke ohne die dünnen, danach die dünnen unter sich
  for (const pass of [false, true]) for (let s = 0; s < n; s++) {
    if (comp[s] >= 0 || slim[s] !== pass || cu.owners[s].net !== net) continue
    const stack = [s]; comp[s] = c; load[c] = false
    while (stack.length) {
      const v = stack.pop()!, o = cu.owners[v]; if (o.kind === 'pad' && !load[c]) { const f = board.footprints[o.i], p = f.pads[o.j!]; load[c] = isPin(p) && carries(board, f, padRoles(board, f), p, amps) }
      for (const w of adj[v]) if (comp[w] < 0 && slim[w] === pass) { comp[w] = c; stack.push(w) }
    }
    c++
  }
  // Pads desselben Bauteils mit gleichem Netz sind innen verbunden (Drain-Fahne und Drain-Beine)
  const mate = new Map<string, number>(), root = Array.from({ length: c }, (_, i) => i), find = (x: number): number => root[x] === x ? x : root[x] = find(root[x])
  cu.owners.forEach((o, i) => { if (o.kind !== 'pad' || comp[i] < 0) return; const k = String(o.i), m = mate.get(k); if (m === undefined) mate.set(k, comp[i]); else if (load[comp[i]] || load[m]) root[find(comp[i])] = find(m) })
  // Graph der Verbünde: Wer mit der gemeinsamen Quelle aller Verbünde mit Lastanschluss auf einem Kreis liegt, liegt zwischen zwei Lasten
  const good = new Set(load.flatMap((l, i) => l ? [find(i)] : [])), src = c, net2: Set<number>[] = Array.from({ length: c + 1 }, () => new Set()), link = (a: number, b: number) => { if (a !== b) { net2[a].add(b); net2[b].add(a) } }
  cu.owners.forEach((_, i) => { if (comp[i] >= 0) for (const w of adj[i]) if (comp[w] >= 0) link(find(comp[i]), find(comp[w])) })
  for (const g of good) link(g, src)
  const on = onCycleWith(net2.map(x => [...x]), src)
  // Ein Stück Kupfer ohne Verbindung zu zwei Lastanschlüssen ist nicht fertig verlegt und lässt sich nicht ausnehmen
  const lone = (from: number) => { const seen = new Set([from]), refs = new Set<number>(); for (const v of seen) for (const w of net2[v]) if (w !== src) seen.add(w); cu.owners.forEach((o, i) => { if (o.kind === 'pad' && comp[i] >= 0 && seen.has(find(comp[i])) && load[comp[i]]) refs.add(o.i) }); return refs.size < 2 }
  const memo = new Map<number, boolean>()
  cu.owners.forEach((o, i) => { if (!own[i]) return; const k = find(comp[i]); if (on.has(k)) return; if (!memo.has(k)) memo.set(k, lone(k)); if (!memo.get(k)) out.add(o.i) })
  return out
}

/** Alle Knoten, die mit s in einem zweifach zusammenhängenden Stück liegen (Hopcroft/Tarjan, ohne Rekursion) */
export function onCycleWith(adj: number[][], s: number): Set<number> {
  const N = adj.length, num = new Int32Array(N).fill(-1), low = new Int32Array(N), it = new Int32Array(N), up = new Int32Array(N).fill(-1), stack: number[] = [], out = new Set<number>(); let t = 0
  num[s] = low[s] = t++; const path = [s]
  while (path.length) {
    const v = path[path.length - 1]
    if (it[v] < adj[v].length) {
      const w = adj[v][it[v]++]
      if (num[w] < 0) { up[w] = v; num[w] = low[w] = t++; path.push(w); stack.push(w) } else if (w !== up[v]) low[v] = Math.min(low[v], num[w])
      continue
    }
    path.pop(); const u = up[v]; if (u < 0) continue
    low[u] = Math.min(low[u], low[v])
    if (low[v] >= num[u]) { const comp = [u]; let w: number; do { w = stack.pop()!; comp.push(w) } while (w !== v); if (u === s && comp.length > 2) comp.forEach(x => out.add(x)) }
  }
  return out
}
