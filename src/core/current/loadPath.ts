// Welches Kupfer eines Netzes führt den Laststrom? Der eingetragene Strom fließt zwischen Klemme, Schalter, Spule und Messwiderstand. Messleitungen,
// Gate-Ansteuerung, Anzeigen und Stützkondensatoren hängen am selben Netz und führen fast nichts: Sie am vollen Strom zu messen, wäre falsch.
// Gerechnet wird am Kupfer: Ein Stück liegt im Laststromweg, wenn es auf einem Weg zwischen zwei verschiedenen Lastanschlüssen liegt. Im Zweifel
// gilt ein Anschluss als Last, damit nichts Echtes verschwindet.
import type { Board, Footprint, Pad } from '../model'
import { isPin } from '../model'
import { analyzeCopper } from '../edit/copper'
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

/** Trägt dieses Pad den Laststrom seines Netzes? */
function carries(board: Board, f: Footprint, roles: Map<string, string>, p: Pad): boolean {
  if (f.dnp) return false
  const k = prefix(f), r = (roles.get(p.num) ?? '').toUpperCase().replace(/~\{|\}|[\s_]/g, '')
  if (/^(TP|H|MH|FID|LED|LD|Y|X|LOGO)$/.test(k)) return false
  if (/^R[A-Z]?$/.test(k)) { const o = ohmOf(f); return o === undefined || o <= 1 }
  if (k === 'C') return /CP_|ELEC|ELKO|ALUM/i.test(f.lib) || /^CAP-(SMD|TH)_(BD|L\d+(\.\d+)?-W\d+(\.\d+)?-R-RD)/i.test(f.lib.split(':').pop() ?? '')
  if (/^(D|CR|ZD|VR)$/.test(k)) return !CLAMP.test(`${f.value} ${f.lib}`)
  if (/^(Q|T|M)$/.test(k) && SMALL_BJT.test(f.value)) return false
  if (/^(Q|T|M)$/.test(k)) return !GATE.test(r) && !(p.num.toUpperCase() === 'G')
  if (/^(U|IC)$/.test(k)) return ![...roles.values()].some(n => DRIVES.test(n.toUpperCase().replace(/~\{|\}|[\s_]/g, ''))) && !SENSES.test(r)
  return true
}

const kept = new WeakMap<Board, Map<string, Map<number, LoadPath>>>()
/** Laststromweg je Netz; fehlt ein Netz, gibt es dort keine zwei Lastanschlüsse und alles gilt als Weg */
export function loadPaths(board: Board, nets: ReadonlySet<number>): Map<number, LoadPath> {
  const key = [...nets].sort((a, b) => a - b).join(), had = kept.get(board)?.get(key); if (had) return had
  const out = new Map<number, LoadPath>(), pins = new Map<number, { f: number; p: number; load: boolean }[]>()
  board.footprints.forEach((f, i) => {
    if (!f.pads.some(p => nets.has(p.net))) return
    const roles = padRoles(board, f); f.pads.forEach((p, j) => { if (nets.has(p.net) && isPin(p)) pins.set(p.net, [...(pins.get(p.net) ?? []), { f: i, p: j, load: carries(board, f, roles, p) }]) })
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
