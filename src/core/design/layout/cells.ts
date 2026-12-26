// Mikro-Anordnungen: jedes Ankerteil (Baustein, Stecker, Taster, LED) mit seinen Kleinteilen als starre Einheit. Die Lage
// ergibt sich aus den Pins, nicht aus festen Koordinaten: Jedes Kleinteil sucht den Platz mit dem kürzesten Weg zu seinem
// Pin, ohne die Ausgänge der übrigen Pins zuzustellen. Für Schaltregler und USB-C gibt es Vorgaben nach Datenblatt.
//
// Quellen (nachgelesen 25.12.2026):
// - Schaltregler AP63200/1/3/5: Datenblatt Diodes Inc., „PCB Layout" und Figure 25 – Eingangskondensator unmittelbar an VIN
//   und GND (unter dem Baustein quer über Pin 3/4), Spule neben SW, Ausgangskondensator unter der Spule mit seiner Masse
//   neben der des Eingangskondensators, BST-Kondensator über Pin 6, darunter Massefläche mit vielen Vias.
// - DRV8833: Datenblatt TI SLVSAR1E, Abschnitt Layout – 10 µF an VM, 10 nF zwischen VCP und VM und 2,2 µF an VINT jeweils
//   so nah wie möglich am Pin.
// - ESP32-S3/-C3: Espressif „ESP Hardware Design Guidelines", PCB Layout und Schematic Checklist – 10 µF und 100 nF am
//   Eingang der Versorgung, Massevia dicht am Kondensator, RC-Glied an EN (10 kΩ, 1 µF) mit kurzer Leitung, Antenne an die
//   Kante (nicht mittig in der Platine), Kupfer daneben frei; USB als Paar ohne Umwege, Quarz ohne fremde Signale darunter.
// - CAN SN65HVD230: Datenblatt TI SLOS346 – 100 nF so nah wie möglich an VCC und GND. Schutz am Bus: Layout-Abschnitt der
//   TI-Datenblätter SN65HVD01 (SLLSEH0) und THVD2410V (SLLSFQ9) – unmittelbar an den Busstecker.
// - RS-485: Datenblatt TI THVD1330 (SLLSFN8) – 100 nF an VCC so nah wie möglich (auf den SP3485 übertragen).
// - USB-Schutz USBLC6-2: ST empfiehlt den Platz so nah wie möglich an der Störquelle, also am Stecker (aus einer
//   Zusammenfassung des Datenblatts, nicht aus dem Dokument selbst gelesen).
// - Laderegler MCP73831: Datenblatt Microchip DS20001984, „PCB Layout Issues" – Akkuanschluss dicht an VBAT und VSS.
import type { Board } from '../../model'
import { netCurrents } from '../../current/ampacity'
import { ISO_GAP, isolatedNets } from '../isolation'
import { isSlowPair } from '../../quality/common'
import { gapOf, shiftBox, unite, type Box, type PadG, type PartG, type Rot } from './geo'
import { rootOf, type PartInfo, type Roles } from './roles'

export interface Placed { fi: number; d: Rot; x: number; y: number }
export interface Cell { root: number; parts: Placed[] }
/** Abstand der Höfe innerhalb einer Einheit: Platz für eine Bahn zwischen den Pads zweier Nachbarn (0,2/0,25/0,2 mm) */
const NEAR = 0.15
const ROTS: Rot[] = [0, 1, 2, 3]

const padBox = (p: PadG, x: number, y: number): Box => [x + p.x - p.hw, y + p.y - p.hh, x + p.x + p.hw, y + p.y + p.hh]
// Toleranz 0,002 mm: die Lagen sind auf 0,001 mm gerundet
const hits = (a: Box, b: Box, g: number) => a[0] < b[2] + g - 2e-3 && a[2] + g - 2e-3 > b[0] && a[1] < b[3] + g - 2e-3 && a[3] + g - 2e-3 > b[1]
const crossing = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) => {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px)
  return o(ax, ay, bx, by, cx, cy) * o(ax, ay, bx, by, dx, dy) < -1e-9 && o(cx, cy, dx, dy, ax, ay) * o(cx, cy, dx, dy, bx, by) < -1e-9
}

/** Feststehendes Ankerteil: room prüft ein Rechteck der Einheit (Ankerteil in Drehung d) gegen Umriss und andere feste Teile; skew: schräg gesetzt */
export interface Held { skew: boolean; room: (r: Box, d: Rot) => boolean; /** Abstand zur Platinenmitte (mm) */ far: (r: Box, d: Rot) => number }
export function buildCells(board: Board, roles: Roles, geoOut: (fi: number) => PartG[], held: ReadonlyMap<number, Held> = new Map()): Cell[] {
  // innerhalb der Einheit zählt der echte Hof, der Zuschlag für die Trennstrecke gilt nur nach außen
  const own = new Map<number, PartG[]>(), geo = (fi: number) => { let g = own.get(fi); if (!g) own.set(fi, g = geoOut(fi).map(q => { const h = q.halo ?? 0; return h ? { ...q, rects: q.rects.map((r): Box => [r[0] + h, r[1] + h, r[2] - h, r[3] - h]) } : q })); return g }
  const by = new Map<number, PartInfo[]>()
  for (const p of roles.parts.values()) { if (p.kind === 'hole') continue; const r = rootOf(roles, p.fi); if (!by.has(r)) by.set(r, []); if (r !== p.fi) by.get(r)!.push(p) }
  const out: Cell[] = []
  for (const [root, sats] of by) {
    const h = held.get(root), c = buildCell(board, roles, geo, root, sats, h)
    out.push({ root, parts: c.parts })
    // was neben einem feststehenden Teil keinen Platz findet, bildet eine eigene Einheit um sein größtes Teil
    if (c.loose.length) {
      const size = (p: PartInfo) => { const u = geo(p.fi)[0].u; return (u[2] - u[0]) * (u[3] - u[1]) + (p.kind === 'fet' || p.kind === 'ic' ? 50 : 0) }, l = [...c.loose].sort((a, b) => size(b) - size(a) || a.fi - b.fi)
      const q = buildCell(board, roles, geo, l[0].fi, l.slice(1)); out.push({ root: l[0].fi, parts: q.parts })
    }
  }
  return out
}

/** Taster und LEDs stehen später in einer Reihe an der Kante: ihre Kleinteile gehören dahinter, nicht daneben. */
function buildCell(board: Board, roles: Roles, geo: (fi: number) => PartG[], root: number, sats: PartInfo[], held?: Held): Cell & { loose: PartInfo[] } {
  const { gnd } = roles, me = roles.parts.get(root)!, g0 = geo(root)
  // Ankerteil so drehen, dass die Steckseite unten liegt; Stiftleisten liegen längs zur Kante; das Funkmodul behält die Antenne oben
  let d0: Rot = 0
  if (me.kind === 'conn' && !held?.skew) {
    const m = ROTS.find(k => g0[k].mouth === 'bottom')
    if (m !== undefined) d0 = m
    else { const w = (k: Rot) => g0[k].u[2] - g0[k].u[0], h = (k: Rot) => g0[k].u[3] - g0[k].u[1]; d0 = w(0) >= h(0) - 1e-6 ? 0 : 1 }
  }
  const cell: Placed[] = [{ fi: root, d: d0, x: 0, y: 0 }]
  // Eingangsseite von Optokopplern: Pads beider Seiten halten die Trennstrecke; Netze mit Strom brauchen vor ihrem Pin Platz für eine breite Bahn
  const iso = new Set(isolatedNets(board)), amps = netCurrents(board), heavy = (n: number) => (amps.get(n)?.current ?? 0) >= 1
  const loose: PartInfo[] = []
  if (!sats.length) return { root, parts: cell, loose }
  const edge = !held?.skew && (me.kind === 'conn' || me.kind === 'button' || me.kind === 'led'), behind = me.kind === 'button' || me.kind === 'led'
  const G = (p: Placed) => geo(p.fi)[p.d]
  const floor = shiftBox(G(cell[0]).body, 0, 0)[3], roof = me.kind === 'rf' ? Math.max(-1e9, ...G(cell[0]).wings.map(w => w[3])) : -1e9
  const left = new Set(sats.map(s => s.fi))
  const put = (fi: number, d: Rot, x: number, y: number) => { cell.push({ fi, d, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }); left.delete(fi) }
  const free = (r: Box, g = NEAR, mask = 3) => cell.every(c => { const q = G(c); return !(q.mask & mask) || !q.rects.some(z => hits(r, shiftBox(z, c.x, c.y), g)) && !q.wings.some(z => hits(r, shiftBox(z, c.x, c.y), 0)) })

  const block = me.kind === 'conn' && !held && g0[d0].mouth !== undefined && /TerminalBlock/i.test(board.footprints[root].lib + (board.footprints[root].props.FootprintId ?? ''))
  const elko = (fi: number) => /CP_|Elec|Tantal/i.test(board.footprints[fi].lib + (board.footprints[fi].props.FootprintId ?? '')) || (roles.parts.get(fi)!.farad ?? 0) >= 9e-5
  buck(); usb()
  if (held && cell.length > 1 && !cell.slice(1).every(c => G(c).rects.every(r => held.room(shiftBox(r, c.x, c.y), d0)))) { for (const c of cell.splice(1)) left.add(c.fi) }

  // Reihenfolge: erst die Kondensatoren am Versorgungspin, dann Quarz, dann nach Stärke der Bindung
  const order = [...sats].filter(s => left.has(s.fi)).sort((a, b) => b.link - a.link || (a.farad ?? 1) - (b.farad ?? 1) || a.fi - b.fi)
  const nPads = new Map<number, number>()
  for (const f of board.footprints) for (const p of f.pads) if (p.net > 0) nPads.set(p.net, (nPads.get(p.net) ?? 0) + 1)
  for (let guard = 0; order.length && guard < 200; guard++) {
    // nur setzen, wessen Bezugsteil schon steht (Lastkondensatoren nach dem Quarz)
    const k = Math.max(0, order.findIndex(s => cell.some(c => c.fi === s.owner)))
    const s = order.splice(k, 1)[0]
    if (loose.some(q => q.fi === s.owner)) loose.push(s); else place(s)
  }
  return { root, parts: cell, loose }

  function place(s: PartInfo) {
    const own = cell.find(c => c.fi === s.owner) ?? cell[0], pads0 = geo(s.fi)[0].pads
    const placed = cell.flatMap(c => G(c).pads.map(p => ({ c, p, x: c.x + p.x, y: c.y + p.y, b: padBox(p, c.x, c.y) })))
    // Ziele je Netz: der zugeordnete Versorgungspin, sonst die Pads des Bezugsteils, sonst alles in der Einheit
    const goal = new Map<number, typeof placed>()
    for (const n of new Set(pads0.map(p => p.net))) {
      let t = placed.filter(q => q.p.net === n)
      if (s.any && n === s.pin!.net) { /* alle */ }
      else if (s.pin && n === s.pin.net) { const e = t.filter(q => q.c === own && s.pin!.pads.includes(q.p.num)); if (e.length) t = e }
      else { const e = t.filter(q => q.c === own); if (e.length) t = e }
      if (t.length) goal.set(n, t)
    }
    // Pull-up eines Pins auf der anderen Seite des Moduls: an die Versorgung, das langsame Signal läuft hinüber. Sonst zöge der
    // Widerstand die Versorgungsleitung an der Antennenkante entlang um das Modul.
    const nets0 = [...goal.keys()].filter(n => !gnd[n]), railN = nets0.find(n => roles.rail[n]), sigN = nets0.find(n => !roles.rail[n]), at = (n: number) => goal.get(n)!.filter(q => q.c === cell[0]).map(q => q.x)
    const over = me.kind === 'rf' && own === cell[0] && /^R\d/i.test(s.ref) && nets0.length === 2 && railN !== undefined && sigN !== undefined && at(railN).length > 0 && at(sigN).length > 0 && at(railN).every(a => at(sigN).every(b => a * b < 0 || Math.abs(a - b) > 12))
    const small = s.farad !== undefined && !(s.farad >= 1e-6), wPin = s.pin ? (small ? 5 : 3) : 1.5, wGnd = s.pin ? 1.2 : 0.15
    // Pins, deren Leitung die Einheit verlässt oder zu einem noch fehlenden Teil führt: ihr Ausgang bleibt frei
    const exits: { net: number; b: Box }[] = []
    for (const q of placed) {
      if (gnd[q.p.net] || (nPads.get(q.p.net) ?? 0) < 2) continue
      const u = shiftBox(G(q.c).body, q.c.x, q.c.y), L = roles.parts.get(q.c.fi)!.kind === 'pass' ? 0.8 : 2.6
      const dl = q.x - u[0], dr = u[2] - q.x, dt = q.y - u[1], db = u[3] - q.y, m = Math.min(dl, dr, dt, db)
      if (m > 2.5) continue
      const w = 0.15
      exits.push({ net: q.p.net, b: m === dl ? [q.b[0] - L, q.y - w, q.b[0], q.y + w] : m === dr ? [q.b[2], q.y - w, q.b[2] + L, q.y + w] : m === dt ? [q.x - w, q.b[1] - L, q.x + w, q.b[1]] : [q.x - w, q.b[3], q.x + w, q.b[3] + L] })
    }
    // Busausgang eines Wandlers (CAN, RS-485): Vor den beiden Pins läuft das Paar zum Schutz und zur Klemme, der Abschluss sitzt daneben
    const lane = busLane()
    const wires: { n: number; ax: number; ay: number; bx: number; by: number }[] = []
    for (const c of cell.slice(1)) for (const p of G(c).pads) {
      if (gnd[p.net]) continue
      const t = placed.filter(q => q.c !== c && q.p.net === p.net).sort((a, b) => Math.hypot(a.x - c.x - p.x, a.y - c.y - p.y) - Math.hypot(b.x - c.x - p.x, b.y - c.y - p.y))[0]
      if (t) wires.push({ n: p.net, ax: c.x + p.x, ay: c.y + p.y, bx: t.x, by: t.y })
    }
    const mates = cell.filter(c => c !== cell[0] && geo(c.fi)[0].pads.length <= 3), all = unite(cell.flatMap(c => G(c).rects.map(r => shiftBox(r, c.x, c.y))))
    // große Teile (Relais) brauchen einen weiteren Suchbereich, dafür gröbere Schritte
    const u0 = geo(s.fi)[0].u, big = Math.max(u0[2] - u0[0], u0[3] - u0[1]), step = big > 7 ? 0.5 : 0.25, reach = Math.ceil((8.5 + (big > 7 ? big : 0)) / step)
    let best: Placed | null = null, bc = Infinity
    const cands = (d: Rot): [number, number][] => {
      const g = geo(s.fi)[d], out: [number, number][] = [], seen = new Set<string>()
      const add = (x: number, y: number) => { const k = `${Math.round(x * 100)}|${Math.round(y * 100)}`; if (!seen.has(k)) { seen.add(k); out.push([x, y]) } }
      for (const p of g.pads) {
        const t = goal.get(p.net)
        if (!t || (gnd[p.net] && goal.size > 1)) continue
        for (const q of t.slice(0, 6)) {
          const cx = q.x - p.x, cy = q.y - p.y
          for (let r = 0; r <= reach; r++) for (const [sx, sy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) for (let k = -12; k <= 12; k++) add(cx + (sx || (sy ? k : 0)) * step, cy + (sy || (sx ? k : 0)) * step)
        }
      }
      // bündig in der Reihe schon gesetzter Kleinteile
      for (const m of mates) for (const b of G(m).rects) for (const r of g.rects) {
        add(m.x, m.y + b[3] - r[1] + NEAR); add(m.x, m.y + b[1] - r[3] - NEAR); add(m.x + b[2] - r[0] + NEAR, m.y); add(m.x + b[0] - r[2] - NEAR, m.y)
      }
      return out
    }
    const eval1 = (d: Rot, x: number, y: number, limit: number): number => {
      const g = geo(s.fi)[d]
      let c = 0
      for (const p of g.pads) {
        const t = goal.get(p.net)
        if (!t) continue
        const b = padBox(p, x, y)
        let m = Infinity
        for (const q of t) { const v = gapOf(b, q.b) + 0.25 * Math.min(Math.abs(b[0] + p.hw - q.x), Math.abs(b[1] + p.hh - q.y)); if (v < m) m = v }
        c += (gnd[p.net] ? wGnd : over && p.net === sigN ? 0.05 : wPin) * m
        if (c >= limit) return c
      }
      const rs = g.rects.map(r => shiftBox(r, x, y))
      for (const r of rs) {
        if (!free(r, NEAR, g.mask) || (held && !held.room(r, d0))) return Infinity
        if (edge && r[3] > floor - 0.5) return Infinity
        if (r[1] < roof) return Infinity
        // hinter Taster und LED bleiben: die Reihe soll eng stehen
        // an der Kante zählt Breite: lieber hinter den Stecker als daneben
        if (me.kind === 'conn') { const b = G(cell[0]).rects[0]; c += 0.35 * (Math.max(0, b[0] - r[0]) + Math.max(0, r[2] - b[2])) }
        // hinter der Schraubklemme steht ihre Belegung auf der Platine
        if (block && r[3] > G(cell[0]).rects[0][1] - 1.5 && r[1] < G(cell[0]).rects[0][1] && r[2] > G(cell[0]).rects[0][0] && r[0] < G(cell[0]).rects[0][2]) c += 16
        if (behind) { const b = G(cell[0]).rects[0]; c += 4 * (Math.max(0, b[0] - r[0] - 0.2) + Math.max(0, r[2] - b[2] - 0.2)) }
      }
      // an einem festen Teil am Rand oder auf einem Ausleger: Kleinteile zur Platinenmitte hin
      if (held) c += 0.4 * held.far(rs[0], d0)
      for (const e of exits) for (const p of rs) if (hits(p, e.b, 0) && !g.pads.some(q => q.net === e.net)) c += heavy(e.net) ? 12 : 1.6
      if (lane) for (const p of rs) if (hits(p, lane, 0)) c += 9
      if (iso.size) for (const p of g.pads) { const b = padBox(p, x, y); for (const q of placed) if (iso.has(p.net) !== iso.has(q.p.net) && gapOf(b, q.b) < ISO_GAP + 0.05) c += 20 }
      // eigene Anschlüsse nicht durch andere Teile verdecken und keine Verbindung kreuzen
      for (const p of g.pads) {
        if (gnd[p.net] || !goal.get(p.net)) continue
        const px = x + p.x, py = y + p.y
        let t = goal.get(p.net)![0]; for (const q of goal.get(p.net)!) if (Math.hypot(q.x - px, q.y - py) < Math.hypot(t.x - px, t.y - py)) t = q
        for (const w of wires) if (w.n !== p.net && crossing(px, py, t.x, t.y, w.ax, w.ay, w.bx, w.by)) c += 2.5
      }
      if (mates.some(m => m.d % 2 === d % 2 && (Math.abs(m.x - x) < 0.01 || Math.abs(m.y - y) < 0.01))) c -= 0.6
      const a = unite([all, ...rs])
      return c + 0.012 * ((a[2] - a[0]) * (a[3] - a[1]) - (all[2] - all[0]) * (all[3] - all[1])) + d * 1e-4
    }
    for (const d of ROTS) for (const [x, y] of cands(d)) { const c = eval1(d, x, y, bc); if (c < bc - 1e-9) { bc = c; best = { fi: s.fi, d, x, y } } }
    if (!best && held) { loose.push(s); return }
    if (!best) {
      // kein Platz am Pin: neben die Einheit
      const g = geo(s.fi)[0]; best = { fi: s.fi, d: 0, x: all[2] - g.u[0] + NEAR, y: Math.min(all[1] - g.u[1], (edge ? floor - 0.6 : 1e9) - g.u[3]) }
    }
    put(best.fi, best.d, best.x, best.y)
  }

  /** Streifen vor zwei benachbarten Buspins desselben Bausteins: so breit wie beide Pins, 3,2 mm lang (Paar mit Anlauf vor den Pads, geschätzt) */
  function busLane(): Box | null {
    const c = cell[0], bus = me.kind === 'ic' ? G(c).pads.filter(p => isSlowPair(board.nets[p.net]) && /[HLAB]$/i.test(board.nets[p.net])) : []
    if (bus.length !== 2 || bus[0].net === bus[1].net || Math.hypot(bus[0].x - bus[1].x, bus[0].y - bus[1].y) > 1.5) return null
    const b = unite(bus.map(p => padBox(p, c.x, c.y))), u = shiftBox(G(c).body, c.x, c.y), L = 3.2
    if (Math.abs(bus[0].y - bus[1].y) < 0.05) return bus[0].y > (u[1] + u[3]) / 2 ? [b[0], b[3], b[2], b[3] + L] : [b[0], b[1] - L, b[2], b[1]]
    return bus[0].x > (u[0] + u[2]) / 2 ? [b[2], b[1], b[2] + L, b[3]] : [b[0] - L, b[1], b[0], b[3]]
  }

  /** Schaltregler im 6-poligen Gehäuse mit VIN und GND an derselben Kante (AP6320x): Anordnung nach Datenblatt, Figure 25. */
  function buck() {
    const pads = g0[0].pads, pin = (re: RegExp) => pads.find(p => re.test(p.pin))
    const sw = pin(/^(SW|LX|PH)$/i), vin = pin(/^(V?IN|PVIN)$/i), gp = pads.find(p => gnd[p.net]), bst = pin(/^(BST|BOOT|CB|BS)$/i)
    if (me.kind !== 'ic' || !sw || !vin || !gp || Math.abs(vin.y - gp.y) > 0.05 || pads.length > 8) return
    const nets = (fi: number) => new Set(geo(fi)[0].pads.map(p => p.net)), find = (f: (n: Set<number>, s: PartInfo) => boolean) => sats.filter(s => left.has(s.fi) && f(nets(s.fi), s)).map(s => s.fi)
    const cin = find((n, s) => n.has(vin.net) && s.farad !== undefined).sort((a, b) => (roles.parts.get(b)!.farad ?? 0) - (roles.parts.get(a)!.farad ?? 0)).filter((fi, _, l) => !elko(fi) || l.every(elko))   // Keramik an die Pins, ein Elko daneben (place)
    const coil = find((n, s) => n.has(sw.net) && /^L\d/i.test(s.ref))[0]
    if (!cin.length || coil === undefined) return
    const out = [...nets(coil)].find(n => n !== sw.net)!, cb = bst ? find(n => n.has(bst.net) && n.has(sw.net))[0] : undefined
    const cout = find((n, s) => n.has(out) && n.has(gp.net) && s.farad !== undefined)
    // nach rechts zeigt die Schaltseite; liegt SW links, wird gespiegelt gerechnet (nur Drehung um 180° ist nicht möglich)
    const right = sw.x > 0, down = vin.y > 0, X = right ? 1 : -1, Y = down ? 1 : -1, u = g0[0].u
    const turnFor = (fi: number, net: number, dir: (p: PadG) => number) => ROTS.reduce((a, b) => dir(geo(fi)[b].pads.find(p => p.net === net)!) > dir(geo(fi)[a].pads.find(p => p.net === net)!) + 0.05 ? b : a)
    let row = down ? u[3] : u[1]
    cin.forEach((fi, k) => {
      // quer unter VIN und GND: Plus unter VIN, Masse unter GND
      const d = turnFor(fi, vin.net, p => -X * p.x), g = geo(fi)[d]
      const y = down ? row + NEAR - g.u[1] : row - NEAR - g.u[3]
      put(fi, d, 0, y)
      if (!k) row = y; row = y + (down ? g.u[3] : g.u[1])
    })
    const dl = turnFor(coil, sw.net, p => -X * p.x), gl = geo(coil)[dl], swp = gl.pads.find(p => p.net === sw.net)!
    let edgeX = right ? u[2] : u[0]
    if (cb !== undefined) {
      const d = turnFor(cb, bst!.net, p => -X * p.x), g = geo(cb)[d], bp = g.pads.find(p => p.net === bst!.net)!
      const x = bst!.x - bp.x, y = down ? u[1] - NEAR - g.u[3] : u[3] + NEAR - g.u[1]
      put(cb, d, x, y)
      edgeX = right ? Math.max(edgeX, x + g.u[2]) : Math.min(edgeX, x + g.u[0])
    }
    // Spule neben SW; steht der BST-Kondensator im Weg, rückt sie nur so weit wie nötig ab
    const xl = right ? u[2] + NEAR - gl.u[0] : u[0] - NEAR - gl.u[2]
    let lx = xl, ly = sw.y - swp.y
    if (!gl.rects.every(r => free(shiftBox(r, lx, ly)))) { lx = right ? edgeX + NEAR - gl.u[0] : edgeX - NEAR - gl.u[2] }
    if (!gl.rects.every(r => free(shiftBox(r, lx, ly)))) return
    put(coil, dl, lx, ly)
    // Ausgangskondensatoren unter der Spule: Plus an ihrem Ausgang, Masse zur Masse des Eingangskondensators
    let ry = ly + (down ? gl.u[3] : gl.u[1])
    const lo = gl.pads.find(p => p.net === out)!
    for (const fi of cout) {
      const d = turnFor(fi, out, p => X * p.x), g = geo(fi)[d], op = g.pads.find(p => p.net === out)!
      const x = lx + lo.x - op.x, y = down ? ry + NEAR - g.u[1] : ry - NEAR - g.u[3]
      put(fi, d, x, y); ry = y + (down ? g.u[3] : g.u[1])
    }
  }

  /** USB-Buchse: Schutzbaustein unmittelbar hinter die Datenpads, D+ und D− laufen gerade hindurch. */
  function usb() {
    if (me.kind !== 'conn' || !/USB/i.test(board.footprints[root].props.FootprintId ?? board.footprints[root].lib)) return
    const j = G(cell[0]), esd = sats.find(s => s.guard && s.owner === root && geo(s.fi)[0].pads.length >= 5)
    if (!esd) return
    const shared = new Set(geo(esd.fi)[0].pads.map(p => p.net).filter(n => !gnd[n] && !roles.rail[n]))
    const dp = j.pads.filter(p => shared.has(p.net))
    if (dp.length < 2) return
    const cx = (Math.min(...dp.map(p => p.x)) + Math.max(...dp.map(p => p.x))) / 2
    let b: { d: Rot; c: number } | null = null
    for (const d of ROTS) {
      const g = geo(esd.fi)[d], sig = g.pads.filter(p => shared.has(p.net)), y0 = Math.max(...sig.map(p => p.y))
      const row = sig.filter(p => p.y > y0 - 0.2)
      if (new Set(row.map(p => p.net)).size < 2) continue
      const c = row.reduce((s, p) => s + Math.min(...dp.filter(q => q.net === p.net).map(q => Math.abs(q.x - cx - p.x))), 0)
      if (!b || c < b.c - 1e-6) b = { d, c }
    }
    if (!b) return
    const g = geo(esd.fi)[b.d], top = Math.min(...j.rects.map(r => r[1]))
    const ex = Math.round(cx * 20) / 20, base = top - 0.5
    put(esd.fi, b.d, ex, base - g.u[3])
    // CC-Widerstände links und rechts daneben auf gleicher Höhe, der CC-Anschluss zeigt zur Buchse
    const cc = sats.filter(s => left.has(s.fi) && s.owner === root && s.kind === 'pass' && geo(s.fi)[0].pads.length === 2).map(s => {
      const n = geo(s.fi)[0].pads.map(p => p.net).find(n => !gnd[n] && !roles.rail[n]), at = j.pads.filter(p => p.net === n)
      return { s, n, x: at.length ? at.reduce((v, p) => v + p.x, 0) / at.length : 0 }
    }).filter(c => c.n !== undefined).sort((a, z) => a.x - z.x)
    if (cc.length === 2) cc.forEach((c, k) => {
      const d = ROTS.find(r => { const ps = geo(c.s.fi)[r].pads; return ps.find(p => p.net === c.n)!.y > ps.find(p => p.net !== c.n)!.y + 0.1 })!, q = geo(c.s.fi)[d]
      put(c.s.fi, d, k ? ex + g.u[2] + NEAR - q.u[0] : ex + g.u[0] - NEAR - q.u[2], base - q.u[3])
    })
  }
}
