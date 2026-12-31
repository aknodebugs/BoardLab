// Welches Kupfer eines Netzes führt den Laststrom? Der eingetragene Strom fließt zwischen Klemme, Schalter, Spule und Messwiderstand. Messleitungen,
// Gate-Ansteuerung, Anzeigen und Stützkondensatoren hängen am selben Netz und führen fast nichts: Sie am vollen Strom zu messen, wäre falsch.
// Gerechnet wird am Kupfer: Ein Stück liegt im Laststromweg, wenn es auf einem Weg zwischen zwei verschiedenen Lastanschlüssen liegt. Im Zweifel
// gilt ein Anschluss als Last, damit nichts Echtes verschwindet.
import type { Board, Footprint, Pad } from '../model'
import { isPin } from '../model'
import { analyzeCopper } from '../edit/copper'
import { padOutline, pointInPoly } from '../geom'
import { padArea } from '../export/paste'
import { classify } from '../packages'
import { ohmOf, resistorRating } from '../parts/resolve'
import { findSeed } from '../parts/db'
import { netVoltages, padRoles, regulatorNets } from '../review/voltages'

export interface LoadPath { tracks: Set<number>; vias: Set<number>; /** Schlüssel: Teil.Pad */ pads: Set<string> }
const prefix = (f: Footprint) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
const GATE = /^(G|GATE|B|BASE)\d?$/, DRIVES = /^(G[HL][A-C1-4]?|[HL]O[A-C1-4]?|[HL]G(ATE)?\d?|DR[HL]|TG|BG|[UL]GATE\d?|H?S?GATE)$/
/** Eingänge, die nur messen oder bezogen auf den Schaltknoten treiben */
const SENSES = /^(SH|SP|SN|SL|HS|VS|ISEN(SE)?|SENSE|CS|CSP|CSN|RS|IS|KELVIN|FB|EN|PG|VDRAIN|BST|BOOT|VB)[A-D0-9PN+-]*$/
const CLAMP = /TVS|ESD|SMAJ|SMBJ|SMCJ|SMF\d|SM8S|P6KE|1\.5KE|5KP|PESD|USBLC|SRV05|ZENER|BZ[TXV]|MMSZ|1SMA|1N47/i

/** Kleinsignaltransistoren schalten Gates und Anzeigen, nicht die Last */
const SMALL_BJT = /MMBT|PMBT|BC8[0-9]{2}|2N[23]\d{3}|DT[AC]\d|S8[05]50|SS8[05]50|MMUN/i

const DIODE_A = new Set([0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 16, 20, 25, 30, 40, 60, 80]), DIODE_V = new Set([20, 30, 35, 40, 45, 50, 60, 80, 90, 100, 120, 150, 200])
/**
 * Dauerstrom kleiner Dioden aus dem Namen (A); was sich nicht eindeutig lesen lässt, gilt als groß genug (1e9), damit kein Laststromweg verschwindet.
 * Reihen: S, ES, US, RS mit Buchstabe für die Spannung („S10MC" = 10 A); MUR und Schottky mit Strom und Spannung in einer Zahl („SK1045" = 10 A, 45 V;
 * „SS310" = 3 A, 100 V; „MUR1560" = 15 A, 600 V). Passen mehrere Aufteilungen, gilt der größere Strom.
 */
export const smallDiode = (f: Footprint) => {
  const v = f.value.trim().toUpperCase()
  if (/^(1N4148|1N914|LL4148|BA[VSTLW]\d|SD103|RB(4|5[12]|7)\d)/.test(v)) return 0.3
  if (/^(1N581[789]|1N400\d|SM400[1-7]|B5819|M[1-7]$)/.test(v)) return 1
  const l = /^(?:ES|US|RS|S)(\d{1,2})[A-M](?!\d)/.exec(v); if (l) return DIODE_A.has(+l[1]) ? +l[1] : 1e9
  const m = /^(MUR|SS|SK|B)(\d{2,5})(?!\d)/.exec(v); if (!m) return 1e9
  const fits = [1, 2].flatMap(k => { const a = +m[2].slice(0, k), r = m[2].slice(k), u = m[1] === 'MUR' || r.length === 1 ? +r * 10 : +r; return r && r[0] !== '0' && DIODE_A.has(a) && (m[1] === 'MUR' ? u >= 50 && u <= 1200 && (r.length === 2 || r === '100' || r === '120') : (DIODE_V.has(u) || DIODE_V.has(10 * u))) ? [a] : [] })
  return fits.length ? Math.max(...fits) : 1e9
}
/** Größter Strom, den dieser Widerstand dauernd aushält (A): √(P/R) mit seiner Nennleistung; ohne lesbaren Wert unbegrenzt */
export const resistorAmps = (f: Footprint) => { const o = ohmOf(f); return o === undefined || o <= 0 ? 1e9 : Math.sqrt(resistorRating(f, classify(f)) / o) }
/** Anzeige-LED: kleine Bauform oder bedrahtet 3/5 mm und keine Angabe von Leistung oder Strom ab 0,1 A; führt höchstens 30 mA (Richtwert) */
const indicator = (f: Footprint) => /0402|0603|0805|1206|LED_D[35]|D[35]\.0mm|[35]mm/i.test(f.lib) && !/\d\s*W\b|COB|(?<![\d.,m])(?:0[.,][1-9]|[1-9])\d*\s*A\b/i.test(f.value)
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

const BACK = /ZENER|BZ[TXV]|MMSZ|1N47|TVS|SM[ABCF8]J?\d|P6KE|ESD/i
/** Anode (A) oder Kathode (K) dieser Diode an einem Netz, soweit die Pinnamen es sagen */
const side = (board: Board, f: Footprint, net: number): string | undefined => { const r = padRoles(board, f), l = new Set(f.pads.filter(p => p.net === net && isPin(p)).map(p => /^(A|ANODE)\d?$/i.test(r.get(p.num) ?? '') ? 'A' : /^(K|C|CATHODE|KATHODE)\d?$/i.test(r.get(p.num) ?? '') ? 'K' : '')); return l.size === 1 ? [...l][0] || undefined : undefined }
const onNets = new WeakMap<Board, Map<number, Footprint[]>>()
/**
 * Dauerstrom, den die übrigen Teile auf der anderen Seite eines Zweipols führen können (A): ein Kondensator keinen, ein Widerstand √(P/R), alles andere
 * beliebig viel. Die Klemmdiode eines Übertragers lädt nur einen Kondensator, den ein Widerstand entleert: Mehr als er abführt, fließt nicht.
 */
export function farAmps(board: Board, f: Footprint, net: number): number {
  const l = [...new Set(f.pads.filter(p => p.net && isPin(p)).map(p => p.net))], o = l.find(n => n !== net); if (l.length !== 2 || !o) return 1e9
  let on = onNets.get(board); if (!on) { onNets.set(board, on = new Map()); for (const g of board.footprints) if (!g.dnp) for (const n of new Set(g.pads.filter(p => p.net && isPin(p)).map(p => p.net))) on.set(n, [...(on.get(n) ?? []), g]) }
  if ((on.get(o)?.length ?? 0) < 2) return 1e9 // die andere Seite ist noch nicht angeschlossen
  let s = 0; for (const g of on.get(o) ?? []) {
    if (g === f || /^(C|TP|H|MH|FID)$/.test(prefix(g))) continue
    const m = new Set(g.pads.filter(p => p.net && isPin(p)).map(p => p.net)); if (prefix(g) === prefix(f) && m.size === 2 && m.has(net)) continue // gleiche Diode daneben
    // Dioden, die mit derselben Seite an diesem Netz hängen, speisen es ebenfalls: Eine nimmt der anderen keinen Strom ab (Z- und Schutzdioden leiten auch rückwärts)
    if (/^D/.test(prefix(f)) && /^D/.test(prefix(g)) && !BACK.test(`${f.value} ${g.value}`)) { const x = side(board, f, o), y = side(board, g, o); if (x && x === y) continue }
    s += /^R[A-Z]?$/.test(prefix(g)) ? resistorAmps(g) : 1e9
  }
  return s
}
const volts = new WeakMap<Board, ReturnType<typeof netVoltages>>()
/** Größter Strom eines Spannungsreglers an diesem Netz (A) aus seinem Höchststrom; am Eingang eines Abwärtswandlers im Verhältnis der Spannungen, mit 80 % Wirkungsgrad. undefined = kein Regler oder Daten fehlen */
export function regAmps(board: Board, f: Footprint, net: number): number | undefined {
  const i = findSeed(f.value, f.props?.LibRef ?? '', f.lib)?.ioutMax; if (!i) return undefined
  const g = regulatorNets(board, f); if (!g || g.inp !== net && g.out !== net && g.sw !== net) return undefined
  if (g.inp !== net) return i
  let v = volts.get(board); if (!v) volts.set(board, v = netVoltages(board))
  const vi = v.get(net)?.v, vo = g.out === undefined ? undefined : v.get(g.out)?.v ?? g.v; return g.topo === 'buck' && vi && vo && vi > vo ? i * vo / vi / 0.8 : g.topo === 'boost' ? undefined : i
}
/** Trägt dieses Pad den Laststrom seines Netzes? amps = Strom des Netzes: Wer davon nicht einmal ein Zehntel verträgt, liegt an einem Abzweig */
export function carries(board: Board, f: Footprint, roles: Map<string, string>, p: Pad, amps = 0): boolean {
  if (f.dnp) return false
  const k = prefix(f), r = (roles.get(p.num) ?? '').toUpperCase().replace(/~\{|\}|[\s_]/g, '')
  if (/^(TP|H|MH|FID|Y|X|LOGO)$/.test(k)) return false
  if (/^(LED|LD)$/.test(k)) return !indicator(f) || amps <= 0.3
  // Ein Widerstand ist Last, wenn er nach Wert und Nennleistung wenigstens ein Zehntel des Netzstroms aushält (Bremswiderstand, Heizung, Messwiderstand)
  if (/^R[A-Z]?$/.test(k)) { const o = ohmOf(f); return o === undefined || o <= 1 || amps > 0 && resistorAmps(f) >= amps / 10 }
  // Eine Lötfläche trägt etwa 5 A je mm² (Richtwert): Reicht sie nicht für ein Zehntel des Netzstroms, ist es ein Nebenverbraucher
  if (p.type === 'smd' && amps > 0 && 5 * f.pads.filter(q => q.net === p.net).reduce((s, q) => s + padArea(q), 0) < amps / 10) return false
  // Auch der Elko führt nur den Wechselanteil, nicht den Dauerstrom des Netzes
  if (k === 'C') return false
  if (/^(D|CR|ZD|VR)$/.test(k)) return !CLAMP.test(`${f.value} ${f.lib}`) && smallDiode(f) >= amps / 10 && (!(amps > 0) || farAmps(board, f, p.net) >= amps / 10)
  if (/^(Q|T|M)$/.test(k)) return !SMALL_BJT.test(f.value) && !GATE.test(r) && p.num.toUpperCase() !== 'G' && !drivers(board).has(f)
  // Ein Schalter mit eingebautem Transistor (Eingang und Ausgang am selben Baustein) führt die Last, auch wenn er zusätzlich ein Gate treibt. Hängt an seinem Gate-Ausgang ein Transistor, ist er dessen Steuerung
  if (/^(U|IC)$/.test(k) && /^(V?IN|V?OUT)\d?$/.test(r) && !drivers(board).has(f) && !f.pads.some(q => q.net && DRIVES.test((roles.get(q.num) ?? '').toUpperCase()) && board.footprints.some(g => /^(Q|T|M)$/.test(prefix(g)) && g.pads.some(x => x.net === q.net))) && [/^V?IN\d?$/, /^V?OUT\d?$/].every(re => [...roles.values()].some(n => re.test(n.toUpperCase())))) return true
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

/** Liegt die Bahn ganz im Pad ihres Netzes, ist dessen Kupfer der Weg, nicht sie */
export const inOwnPad = (board: Board, t: Board['tracks'][number]): boolean => {
  const pts = [t.a, { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, t.b]
  return !t.m && board.footprints.some(f => f.pads.some(p => p.net === t.net && p.layers.includes(t.layer) && Math.hypot(p.at.x - t.a.x, p.at.y - t.a.y) <= Math.hypot(p.size.x, p.size.y) && (o => pts.every(q => pointInPoly(q.x, q.y, o)))(padOutline(p))))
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
