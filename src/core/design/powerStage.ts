// Leistungsteil (Entwurf): hohe Ströme sauber führen. Aus Netzen, Strömen und Bausteingruppen wird die Leistungsstufe
// erkannt – eine Einspeiseklemme, eine Stromschiene und je Kanal ein Schalter mit seiner Lastklemme – und als eigene Zone
// an einer Kante angeordnet:
//
//   Plus geschaltet (high):  Steuerteil je Kanal            Minus geschaltet (low):  Steuerteil je Kanal
//                            ═══ Schiene (oben, F.Cu) ═══                             Schalter
//                            Schalter   ║ Zuleitung                                   Klemmen ══ Schiene (unten, B.Cu) ══
//                            Klemmen    Einspeisung  Klemmen                          (Einspeisung in derselben Reihe)
//
// Die Einspeisung sitzt in der Mitte der Reihe: Nach links und rechts fließt nur je die Hälfte des Stroms. Schiene und
// Ausgänge werden Kupferflächen (Pour.firm) statt Leiterbahnen – fremde Bahnen schneiden sie nicht. powerPaths misst
// danach die freie Kupferbreite jedes Strompfads und vergleicht sie mit IPC-2221 (10 K, Außenlage).
// Hängt die Schiene hinter einem Verpolschutz (P-MOSFETs zwischen Klemme und Schiene), sitzen diese MOSFETs vor der Einspeiseklemme
// wie die Schalter der Kanäle: Kühlfahnen zur Klemme (eigene Fläche des Eingangsnetzes), Source-Pads an der Schiene.
// Rein: gleiche Platine = gleiches Ergebnis. Die Lage auf der Platine bestimmt autoPlace (PlaceJoin).
import type { Board, Footprint, Pour, Vec2, Via } from '../model'
import { footprintBox, moveFootprint, newPour, removePour, rotateFootprint } from '../edit/edit'
import { padOutline, rotate } from '../geom'
import { freeWidth, freeWidthNet, refillZones, type WidthMemo } from '../edit/pour'
import { ipc2221Width } from '../checks'
import { netCurrents, viaCurrent } from '../current/ampacity'
import { foil as thick } from '../current/barrel'
import { isInner } from '../edit/layers'
import { GND_RE } from '../netNames'
import { rulesOf } from '../rules'
import { buildRouteGrid } from '../edit/pathfind'
import { isConnector, mouthOf, placeBoxOf, placeGroups, type PlaceJoin, type Side } from './place'

/** Ab dieser Strombreite (mm, 35 µm außen, 10 K) wird ein Netz als Fläche geführt statt als Leiterbahn. */
export const POUR_FROM = 3
/** Breite der Abgriffe eines Flächen-Netzes (Pull-up, Messung, Logikversorgung) in mm */
export const TAP_WIDTH = 0.4
/** Verbindungs-Vias zwischen den beiden Lagen der Zuleitung */
export const STAGE_VIA = { d: 1.0, drill: 0.5 }
/** Schraubklemmen (Bohrung ab 1,2 mm) werden an Masseflächen voll angebunden */
export const SOLID_DRILL = 1.2

/** Kleinste Pad-Teilung (mm), ab der ein Teil ohne Transistor-Bezeichner als Schalter einer Leistungsfläche gilt (Richtwert) */
export const STAGE_PITCH = 1
/** Ab so vielen Minus-Schaltern sitzt die Freilaufdiode zwischen Klemme und Schalter statt neben der Klemme: Die Reihe bestimmt dann die Breite der Platine */
export const FLY_OVER = 5
const flyOver = (st: PowerStage) => st.side === 'low' && st.channels.length >= FLY_OVER
const padPitch = (f: Footprint) => {
  let d = Infinity
  for (let i = 0; i < f.pads.length; i++) for (let j = i + 1; j < f.pads.length; j++) { const e = Math.hypot(f.pads[i].at.x - f.pads[j].at.x, f.pads[i].at.y - f.pads[j].at.y); if (e > 0.05 && f.pads[i].num !== f.pads[j].num) d = Math.min(d, e) }
  return d
}

export interface StageChannel { /** Gruppe des Schalters */ sw: string; /** Gruppe der Lastklemme */ term: string; /** Ausgangsnetz */ out: number; amps: number; /** Bezeichner des Schalters (FET) */ q: string }
export interface PowerStage {
  /** high: der Schalter liegt in der Schiene (Plus geschaltet); low: die Schiene geht an die Klemmen, geschaltet wird das Minus */
  side: 'high' | 'low'
  bus: number; busAmps: number
  /** Gruppe und Bezeichner der Einspeiseklemme */
  input: string; inputRef: string
  channels: StageChannel[]
  /** Pufferkondensator der Schiene (Elko zwischen Schiene und Masse): Gruppe und Bezeichner – er sitzt am Ende der Schiene */
  cap?: { group: string; ref: string }
  /** Verpolschutz zwischen Einspeiseklemme und Schiene: Gruppe, MOSFETs (parallel) und das Netz an der Klemme */
  feed?: { group: string; refs: string[]; raw: number }
  /** Überspannungsschutz an der Einspeisung: Gruppe und Diode – sie sitzt unmittelbar neben der Klemme */
  tvs?: { group: string; ref: string }
  /** Freilaufdiode je Kanal (Reihenfolge wie channels), sie sitzt neben der Lastklemme */
  fly?: (string | undefined)[]
}
/** Leistungsdiode (SMA bis SMC) zwischen zwei Netzen */
const bridge = (f: Footprint, a: number, other: (n: number) => boolean) => /D_SM[ABC](?:_|$)/.test(f.props.FootprintId ?? f.lib) && f.pads.some(p => p.net === a) && f.pads.some(p => p.net !== a && p.net > 0 && other(p.net))
export interface PowerPath { name: string; net: string; layer: string; amps: number; /** nötige und vorhandene Kupferbreite in mm */ need: number; have: number; ok: boolean; /** Stelle auf der Platine (nur bei gerechneter Verteilung) */ at?: Vec2 }

type Box = [number, number, number, number]
const r2 = (v: number) => Math.round(v * 100) / 100
const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })

/**
 * Leistungsstufe erkennen: Schiene = Netz mit dem größten Strom, das als Leiterbahn breiter als POUR_FROM sein müsste und
 * an einer Klemme hängt; Kanal = Stromnetz (ab 1 A), das genau eine Klemme mit einem Schalter verbindet. amps: Strom je
 * Netz (Index), sonst aus Netzklassen und Netzströmen der Platine.
 */
export function findPowerStage(board: Board, amps?: Map<number, number>): PowerStage | null {
  const cur = amps ?? new Map([...netCurrents(board)].map(([n, c]) => [n, c.current] as const))
  if (!cur.size) return null
  const fpBy = new Map(board.footprints.filter(f => f.ref).map(f => [f.ref, f] as const))
  const gs = [...placeGroups(board)].map(([id, refs]) => {
    const fps = refs.map(r => fpBy.get(r)).filter((f): f is Footprint => !!f)
    return { id, fps, conn: fps.some(isConnector), nets: new Set(fps.flatMap(f => f.pads.map(p => p.net)).filter(n => n > 0)) }
  })
  const heavy = [...cur].filter(([n, a]) => a >= 1 && n > 0 && !GND_RE.test(board.nets[n] ?? '')).sort((x, y) => y[1] - x[1] || x[0] - y[0])
  // Als Schalter kommen nur Transistoren (Q…) und Teile mit grober Pad-Teilung infrage: Eine Fläche um einen Treiber im
  // Feinraster (TSSOP, QFN) schlösse dessen Nachbarpins ein
  const canSwitch = (f: Footprint) => /^Q\d/.test(f.ref) || padPitch(f) >= STAGE_PITCH
  const padArea = (f: Footprint, net: number) => f.pads.reduce((s, p) => s + (p.net === net ? p.size.x * p.size.y : 0), 0)
  /** Netz an der Kühlfahne (größtes Pad) – beim Schalter der Ausgang, beim Verpolschutz die Klemme */
  const tabNet = (f: Footprint) => [...f.pads].sort((x, y) => y.size.x * y.size.y - x.size.x * x.size.y)[0]?.net ?? 0
  for (const [bus, busAmps] of heavy) {
    if (ipc2221Width(busAmps, 0.035) <= POUR_FROM) break
    const found: (StageChannel & { side: 'high' | 'low' })[] = []
    for (const [out, a] of heavy) {
      if (out === bus) continue
      const terms = gs.filter(g => g.conn && g.nets.has(out)), sws = gs.filter(g => !g.conn && g.nets.has(out))
      if (terms.length !== 1 || !sws.length) continue
      // Schalter: das Bauteil mit der größten Pad-Fläche am Ausgang (Kühlfahne des FET)
      let best: { id: string; f: Footprint; ar: number } | null = null
      // (ein Transistor – Bezeichner Q… – geht vor: die Freilaufdiode im SMA-Gehäuse hat größere Pads als ein SOT-23)
      for (const g of sws) for (const f of g.fps) { if (!canSwitch(f)) continue; const ar = padArea(f, out) + (/^Q\d/.test(f.ref) ? 1e6 : 0); if (ar > 0 && (!best || ar > best.ar + 1e-9)) best = { id: g.id, f, ar } }
      if (!best) continue
      const side = best.f.pads.some(p => p.net === bus) ? 'high' : terms[0].nets.has(bus) ? 'low' : null
      // kein Kanal, sondern der Verpolschutz: Kühlfahne an der Schiene, oder das Netz führt den ganzen Strom der Schiene
      if (side === 'high' && (tabNet(best.f) === bus || a >= busAmps - 1e-9)) continue
      if (!side || found.some(c => c.term === terms[0].id || c.q === best!.f.ref)) continue
      found.push({ sw: best.id, term: terms[0].id, out, amps: a, q: best.f.ref, side })
    }
    if (!found.length) continue
    const side = found.filter(c => c.side === 'high').length >= found.length / 2 ? 'high' : 'low'
    const channels = found.filter(c => c.side === side).map(({ side: _s, ...c }) => c).sort((x, y) => natural(board.nets[x.out], board.nets[y.out]))
    // Verpolschutz: MOSFETs mit der Kühlfahne am Klemmennetz und der Source an der Schiene
    let feed: PowerStage['feed'], inNet = bus
    for (const g of gs) {
      const qs = g.fps.filter(f => /^Q\d/.test(f.ref) && f.pads.some(p => p.net === bus) && tabNet(f) > 0 && tabNet(f) !== bus && gs.some(t => t.conn && t.nets.has(tabNet(f))))
      if (g.conn || !qs.length || channels.some(c => c.sw === g.id)) continue
      inNet = tabNet(qs[0]); feed = { group: g.id, raw: inNet, refs: qs.filter(f => tabNet(f) === inNet).map(f => f.ref).sort(natural) }
      break
    }
    const inputs = gs.filter(g => g.conn && g.nets.has(inNet) && !channels.some(c => c.term === g.id))
      .map(g => ({ g, f: g.fps.filter(isConnector).sort((x, y) => padArea(y, inNet) - padArea(x, inNet))[0] })).filter(x => x.f && padArea(x.f, inNet) > 0)
      .sort((x, y) => padArea(y.f, inNet) - padArea(x.f, inNet))
    if (!inputs.length) continue
    // Pufferkondensator: einzelner Elko (CP_…) zwischen Schiene und Masse in einer eigenen Gruppe
    const capG = gs.find(g => !g.conn && g.fps.length === 1 && /:CP_/i.test(g.fps[0].props.FootprintId ?? g.fps[0].lib) && g.fps[0].pads.some(p => p.net === bus) && g.fps[0].pads.every(p => p.net === bus || GND_RE.test(board.nets[p.net] ?? '')))
    const isGnd = (n: number) => GND_RE.test(board.nets[n] ?? ''), tg = gs.find(g => !g.conn && g.fps.length === 1 && bridge(g.fps[0], inNet, isGnd))
    const fly = channels.map(c => gs.find(g => g.id === c.sw)?.fps.find(f => bridge(f, c.out, side === 'high' ? isGnd : n => n === bus))?.ref)
    return { side, bus, busAmps, ...(tg ? { tvs: { group: tg.id, ref: tg.fps[0].ref } } : {}), ...(fly.some(Boolean) ? { fly } : {}), input: inputs[0].g.id, inputRef: inputs[0].f.ref, channels, ...(capG ? { cap: { group: capG.id, ref: capG.fps[0].ref } } : {}), ...(feed ? { feed } : {}) }
  }
  return null
}

// ── Rahmen: gerechnet wird so, als läge die Kante mit den Klemmen unten (y wächst zur Kante) ──
function frame(side: Side): { toL: (p: Vec2) => Vec2; toB: (p: Vec2) => Vec2 } {
  if (side === 'top') return { toL: p => ({ x: -p.x, y: -p.y }), toB: p => ({ x: -p.x, y: -p.y }) }
  if (side === 'left') return { toL: p => ({ x: p.y, y: -p.x }), toB: p => ({ x: -p.y, y: p.x }) }
  if (side === 'right') return { toL: p => ({ x: -p.y, y: p.x }), toB: p => ({ x: p.y, y: -p.x }) }
  return { toL: p => p, toB: p => p }
}
const boxOfPts = (pts: Vec2[]): Box => [Math.min(...pts.map(p => p.x)), Math.min(...pts.map(p => p.y)), Math.max(...pts.map(p => p.x)), Math.max(...pts.map(p => p.y))]
const unite = (bs: Box[]): Box => [Math.min(...bs.map(b => b[0])), Math.min(...bs.map(b => b[1])), Math.max(...bs.map(b => b[2])), Math.max(...bs.map(b => b[3]))]
const midX = (bs: Box[]) => { const u = unite(bs); return (u[0] + u[2]) / 2 }
/** Kanal, dessen Anschluss am weitesten von x entfernt liegt – gemessen an der Mitte aller seiner Pads, nicht an einer Kante:
 *  Sonst gälten links und rechts verschiedene Maßstäbe, und ein breites Pad verdeckte den wirklich äußersten Kanal. */
export const outermost = (ks: number[], pads: Box[][], x: number) => [...ks].sort((p, q) => Math.abs(midX(pads[q]) - x) - Math.abs(midX(pads[p]) - x))[0]
const padPoly = (p: Footprint['pads'][number]) => padOutline(p)
/** nötige Kupferbreite (mm) nach IPC-2221, 10 K; innen ist das Kupfer dünner und kühlt schlechter */
export const stageNeed = (b: Board, layer: string, amps: number) => ipc2221Width(amps, thick(b, layer), 10, !isInner(layer))

interface Geo {
  side: Side; toL: (p: Vec2) => Vec2; toB: (p: Vec2) => Vec2
  /** Pads in Rahmenkoordinaten */
  inPads: Box[]; chBus: Box[][]; chOutQ: Box[][]; chOutT: Box[][]; /** Pad der Freilaufdiode am Ausgang */ chOutD: Box[][]
  /** Spalte je Kanal: Schalter und Klemme zusammen (so breit darf die Ausgangsfläche werden) */
  chCol: Box[]
  /** Strom links und rechts der Einspeisung, Kanäle je Seite (Index) */
  left: number; right: number; leftCh: number[]; rightCh: number[]
  /** Schiene */
  band: Box
  /** Zuleitung von der Einspeisung zur Schiene (nur high) */
  trunk?: Box
  /** Mitte der Schiene über der Zuleitung bzw. an der Einspeisung */
  jun: Vec2
  /** Masse-Rückweg: Netz, Massepads der Einspeisung und je Kanal (low: Source des Schalters, high: Massepin der Lastklemme) */
  gnd?: number; gndIn: Box[]; chGnd: Box[][]
  /** nur low: Massefläche oben über den Source-Pads (gband) mit Zuleitung zur Einspeisung (gtrunk), Mitte darüber (gjun) */
  gband?: Box; gtrunk?: Box; gjun?: Vec2
  /** Verpolschutz: Kühlfahnen und Source-Pads je MOSFET, Umriss der Reihe, Fläche der Klemme (raw, oben) und ihr Teil an den Stiften
   *  (rawPins, auch unten), Sammelpunkt vor den Fahnen (rj); low: Fläche der Schiene über den Source-Pads (fbus, oben) */
  feed?: { tabs: Box[][]; src: Box[][]; box: Box; raw: Box; rawPins: Box; rj: Vec2; fbus?: Box }
}

function stageGeo(b: Board, st: PowerStage): Geo | null {
  const by = new Map(b.footprints.filter(f => f.ref).map(f => [f.ref, f] as const))
  const groups = placeGroups(b)
  const fin = by.get(st.inputRef)
  if (!fin) return null
  const side = mouthOf(fin) ?? 'bottom', { toL, toB } = frame(side)
  const lbox = (pts: Vec2[]) => boxOfPts(pts.map(toL))
  const pads = (fps: (Footprint | undefined)[], net: number) => fps.flatMap(f => f ? f.pads.filter(p => p.net === net && p.type !== 'np_thru').map(p => lbox(padPoly(p))) : [])
  const fpsOf = (id: string) => (groups.get(id) ?? []).map(r => by.get(r))
  const inPads = pads([fin], st.feed?.raw ?? st.bus)
  if (!inPads.length) return null
  const fq = (st.feed?.refs ?? []).map(r => by.get(r)).filter((f): f is Footprint => !!f)
  let feed: Geo['feed']
  if (st.feed && fq.length) {
    const tabs = fq.map(f => pads([f], st.feed!.raw)), src = fq.map(f => pads([f], st.bus)), box = unite(fq.map(f => lbox(boxCorners(footprintBox(f)))))
    const inU = unite(inPads), tU = unite(tabs.flat()), body = lbox(boxCorners(placeBoxOf(fin)))
    // Minus-Schalter: auf der Plus-Seite so weit wie die MOSFETs (unten liegt dort die Schiene, der Strom fließt nur oben), zur
    // Masse hin nur bis zur Mitte zwischen den Stiften – daneben kommt die Masse-Zuleitung herunter
    const low = st.side === 'low', gp = low ? fin.pads.filter(p => GND_RE.test(b.nets[p.net] ?? '')).map(p => lbox(padPoly(p))) : []
    const gLeft = gp.length > 0 && midX(gp) < midX(inPads), gRight = gp.length > 0 && !gLeft, gu = gp.length ? unite(gp) : inU
    const px0 = gLeft ? (gu[2] + inU[0]) / 2 : Math.max(inU[0] - (low ? 6 : 3.2), low ? Math.min(body[0] + 0.2, box[0]) : body[0] + 0.2)
    const px1 = gRight ? (gu[0] + inU[2]) / 2 : Math.min(inU[2] + (low ? 6 : 3.2), low ? Math.max(body[2] - 0.2, box[2]) : body[2] - 0.2), ym = (tU[3] + inU[1]) / 2
    // Die Fläche an den Fahnen reicht bis knapp vor die Stifte; darunter nur noch so breit wie die Plus-Stifte mit Rand
    feed = { tabs, src, box, raw: [Math.min(box[0], px0), tU[1], Math.max(box[2], px1), Math.max(ym, inU[1] - 1)], rawPins: [px0, tU[1], px1, inU[3] + 0.6], rj: { x: (Math.max(px0, tU[0]) + Math.min(px1, tU[2])) / 2, y: tU[3] + 0.4 } }
    const tp = st.tvs ? pads([by.get(st.tvs.ref)], st.feed.raw) : []
    if (tp.length) { const u = unite(tp); if (u[3] <= feed.raw[3] + 0.5) feed.raw = [Math.min(feed.raw[0], u[0] - 0.3), feed.raw[1], Math.max(feed.raw[2], u[2] + 0.3), feed.raw[3]] }
  }
  const chOutQ = st.channels.map(c => pads([by.get(c.q)], c.out)), chOutT = st.channels.map(c => pads(fpsOf(c.term), c.out)), chOutD = st.channels.map((c, k) => st.fly?.[k] ? pads([by.get(st.fly[k]!)], c.out) : [])
  const chBus = st.channels.map(c => st.side === 'high' ? pads([by.get(c.q)], st.bus) : pads(fpsOf(c.term), st.bus))
  if (chBus.some(x => !x.length) || chOutQ.some(x => !x.length) || chOutT.some(x => !x.length)) return null
  const chCol = st.channels.map(c => unite([lbox(boxCorners(footprintBox(by.get(c.q)!))), ...fpsOf(c.term).filter((f): f is Footprint => !!f).map(f => lbox(boxCorners(placeBoxOf(f))))]))
  const cx = midX
  const cy = (bs: Box[]) => bs.reduce((s, q) => s + (q[1] + q[3]) / 2, 0) / bs.length
  const xin = cx(inPads)
  const leftCh = st.channels.map((_, k) => k).filter(k => cx(chBus[k]) < xin), rightCh = st.channels.map((_, k) => k).filter(k => cx(chBus[k]) >= xin)
  const sum = (ks: number[]) => ks.reduce((s, k) => s + st.channels[k].amps, 0)
  const left = sum(leftCh), right = sum(rightCh), most = Math.max(left, right)
  const all = unite(chBus.flat())
  // Masse-Rückweg: derselbe Strom fließt über Masse zur Einspeisung zurück
  const gndPad = fin.pads.find(p => p.net > 0 && p.net !== st.bus && GND_RE.test(b.nets[p.net] ?? ''))
  const gnd = gndPad?.net
  const gndIn = gnd === undefined ? [] : pads([fin], gnd)
  const chGnd = gnd === undefined ? [] : st.channels.map(c => st.side === 'high' ? pads(fpsOf(c.term), gnd) : pads([by.get(c.q)], gnd))
  const G = gnd !== undefined && gndIn.length && chGnd.every(x => x.length) ? { gnd, gndIn, chGnd } : { gndIn: [] as Box[], chGnd: [] as Box[][] }
  // Plus-Pad des Pufferkondensators: Die Schiene reicht bis darüber (er sitzt an ihrem Ende)
  const capP = st.cap ? pads([by.get(st.cap.ref)], st.bus) : []
  const capU = capP.length ? unite(capP) : null
  if (st.side === 'high') {
    // Schiene über den Anschlüssen der Schalter: die Pads liegen zur Hälfte darin (0,1 mm darüber hinaus, sonst entscheidet der Rundungsrest); 1,5 mm Zuschlag für die Kerben der
    // Nachbarpins (halbes Gate-Pad samt Abstand)
    const yb = cy([...chBus.flat(), ...(feed?.src.flat() ?? [])]), H = Math.max(3, Math.ceil((stageNeed(b, 'F.Cu', most) + 1.5) * 10) / 10)
    const inU = unite(inPads), body = lbox(boxCorners(placeBoxOf(fin)))
    const tx0 = feed ? feed.box[0] : Math.max(inU[0] - 3.2, body[0] + 0.2), tx1 = feed ? feed.box[2] : Math.min(inU[2] + 3.2, body[2] - 0.2)
    const trunk: Box = [tx0, yb - H, tx1, inU[3] + 0.6]
    const band: Box = [Math.min(all[0], tx0, capU ? capU[0] - 0.3 : Infinity) - 0.8, yb - H, Math.max(all[2] + 0.8, tx1 + 0.8, capU ? capU[2] + 0.3 : -Infinity), yb + 0.1]
    return { side, toL, toB, inPads, chBus, chOutQ, chOutT, chOutD, chCol, left, right, leftCh, rightCh, band, ...(feed ? { feed } : { trunk }), jun: { x: (tx0 + tx1) / 2, y: yb - H / 2 }, ...G }
  }
  // Schiene auf der Unterseite über die Reihe der Klemmenstifte. Die Stifte der geschalteten Ausgänge stanzen Löcher
  // hinein – die nötige Breite liegt deshalb als durchgehender Streifen ganz hinter der Stiftreihe (zur Platinenmitte),
  // die Stifte selbst sitzen im Rand der Schiene
  const u = unite([...chBus.flat(), ...inPads]), yPin = cy([...chBus.flat(), ...inPads]), half = (u[3] - u[1]) / 2
  const strip = Math.max(2, Math.ceil((stageNeed(b, 'B.Cu', most) + 0.3) * 10) / 10)
  // (bis unter das Plus-Pad des Pufferkondensators samt Platz für dessen Verbindungs-Vias daneben)
  const band: Box = [Math.min(u[0] - 1, capU ? capU[0] - 0.3 : Infinity), yPin - half - 0.3 - strip, Math.max(u[2] + 1, capU ? capU[2] + 2 : -Infinity), yPin + half + 0.3]
  // Masse oben: Fläche über den Source-Pads der Schalter (wie die Schiene beim Plus-Schalten) mit Zuleitung zum Massepin
  // der Einspeisung – der Rückstrom aller Lasten fließt hier, nicht über Stichleitungen und einzelne Vias
  let gcu: { gband: Box; gtrunk: Box; gjun: Vec2 } | undefined
  if (feed) {
    // Source-Pads des Verpolschutzes: Fläche oben mit Vias, von dort unten zur Schiene (unter den MOSFETs hindurch)
    const s = unite(feed.src.flat())
    feed.fbus = [feed.box[0], s[1] - 3.4, feed.box[2], (s[1] + s[3]) / 2]
  }
  if (G.gnd !== undefined && feed?.fbus) {
    // Mit Verpolschutz: Die Zuleitung der Masse läuft neben den MOSFETs zum Massestift, die Massefläche oben um sie herum
    const src = G.chGnd.flat(), ys = cy(src), sa = unite(src), gi = unite(G.gndIn), left = midX(G.gndIn) < midX(inPads)
    const H = Math.max(2.5, Math.ceil((stageNeed(b, 'F.Cu', most) + 1.5) * 10) / 10), W = feedTrunk(b, st)
    const gtrunk: Box = left ? [feed.box[0] - 0.4 - W, Math.min(ys - H, feed.fbus[1] - 0.4 - H), feed.box[0] - 0.4, gi[3] + 0.6] : [feed.box[2] + 0.4, Math.min(ys - H, feed.fbus[1] - 0.4 - H), feed.box[2] + 0.4 + W, gi[3] + 0.6]
    gcu = { gtrunk, gband: [Math.min(sa[0] - 0.8, gtrunk[0]), gtrunk[1], Math.max(sa[2] + 0.8, gtrunk[2]), ys + 0.1], gjun: { x: (gtrunk[0] + gtrunk[2]) / 2, y: gtrunk[1] + H / 2 } }
  } else if (G.gnd !== undefined) {
    const src = G.chGnd.flat(), ys = cy(src), sa = unite(src)
    const H = Math.max(2.5, Math.ceil((stageNeed(b, 'F.Cu', most) + 1.5) * 10) / 10)
    const inU = unite([...inPads, ...G.gndIn]), body = lbox(boxCorners(placeBoxOf(fin)))
    const tx0 = Math.max(inU[0] - 3.2, body[0] + 0.2), tx1 = Math.min(inU[2] + 3.2, body[2] - 0.2)
    // 0,1 mm über die Pad-Mitte hinaus: genau auf ihr entschiede der Rundungsrest, ob das Pad in der Fläche sitzt
    gcu = { gtrunk: [tx0, ys - H, tx1, inU[3] + 0.6], gband: [Math.min(sa[0], tx0) - 0.8, ys - H, Math.max(sa[2], tx1) + 0.8, ys + 0.1], gjun: { x: (tx0 + tx1) / 2, y: ys - H / 2 } }
  }
  return { side, toL, toB, inPads, chBus, chOutQ, chOutT, chOutD, chCol, left, right, leftCh, rightCh, band, jun: { x: xin, y: yPin }, ...G, ...gcu, ...(feed ? { feed } : {}) }
}
/** Breite (mm) der Masse-Zuleitung neben den MOSFETs des Verpolschutzes (nur Minus-Schalter): ganzer Strom auf der Oberseite */
const feedTrunk = (b: Board, st: PowerStage) => Math.max(4, Math.ceil((stageNeed(b, 'F.Cu', st.busAmps) + 2.2) * 10) / 10)
const boxCorners = (x: Box): Vec2[] => [{ x: x[0], y: x[1] }, { x: x[2], y: x[1] }, { x: x[2], y: x[3] }, { x: x[0], y: x[3] }]

/**
 * Leistungsteil anordnen (Klemmen unten in einer Reihe, Einspeisung in der Mitte, Schalter davor, Steuerteil dahinter).
 * Legt nur die Lage der Bauteile zueinander fest; join sagt autoPlace, dass sie als ein Kantenteil gesetzt werden.
 */
export function arrangePowerStage(board: Board, st: PowerStage, o: { gap?: number; side?: Side } = {}): { board: Board; join: PlaceJoin } {
  let b = board
  // tight: zwischen Klemme und Schalter bleibt eine Zeile für die Klemmenbelegung im Druck
  const gap = o.gap ?? 1, tight = 1.9
  const groups = placeGroups(board)
  const fi = (ref: string) => b.footprints.findIndex(f => f.ref === ref)
  const fisOf = (id: string) => (groups.get(id) ?? []).map(fi).filter(i => i >= 0)
  const boxU = (fis: number[]) => unite(fis.map(i => placeBoxOf(b.footprints[i])))
  const turn = (fis: number[], deg: number) => {
    const u = unite(fis.map(i => footprintBox(b.footprints[i]))), c = { x: (u[0] + u[2]) / 2, y: (u[1] + u[3]) / 2 }
    for (const i of fis) {
      const at = b.footprints[i].at, r = rotate({ x: at.x - c.x, y: at.y - c.y }, deg)
      b = rotateFootprint(b, i, deg)
      b = moveFootprint(b, i, { x: c.x + r.x - at.x, y: c.y + r.y - at.y })
    }
  }
  const shift = (fis: number[], d: Vec2) => { for (const i of fis) b = moveFootprint(b, i, d) }
  const padC = (fis: number[], keep: (net: number) => boolean): Vec2 | null => {
    const ps = fis.flatMap(i => b.footprints[i].pads.filter(p => p.net > 0 && p.type !== 'np_thru' && keep(p.net)))
    return ps.length ? { x: ps.reduce((s, p) => s + p.at.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.at.y, 0) / ps.length } : null
  }
  /** die beste von vier Drehungen einstellen (höchste Wertung; bei Gleichstand die kleinere Drehung) */
  const bestTurn = (fis: number[], score: () => number) => {
    let best = 0, bs = -Infinity
    for (let k = 0; k < 4; k++) { if (k) turn(fis, 90); const s = score(); if (s > bs + 1e-6) { bs = s; best = k } }
    turn(fis, 90)
    for (let k = 0; k < best; k++) turn(fis, 90)
  }
  const faceDown = (fis: number[]) => { const a = fis.find(i => isConnector(b.footprints[i])); if (a !== undefined) bestTurn(fis, () => mouthOf(b.footprints[a]) === 'bottom' ? 1 : 0) }

  /** Diode di neben die Klemme tf, auf der Seite ihres Stifts am Netz n: Pad an n auf Höhe vor den Stiften, das andere zur Kante */
  const beside = (di: number, tf: number[], n: number) => {
    bestTurn([di], () => { const p1 = padC([di], x => x === n), p2 = padC([di], x => x !== n); return p1 && p2 ? p2.y - p1.y : 0 })
    const u = boxU(tf), d = footprintBox(b.footprints[di]), t = padC(tf, x => x === n)!, left = t.x <= (u[0] + u[2]) / 2 + 1e-6
    const pin = Math.min(...tf.flatMap(i => b.footprints[i].pads.filter(p => p.net === n).map(p => p.at.y - p.size.y / 2))), pad = Math.max(...b.footprints[di].pads.filter(p => p.net === n).map(p => boxOfPts(padPoly(p))[3]))
    // das Pad endet 1 mm vor den Stiften, dort endet auch die Fläche; bei langen Gehäusen so, dass der Hof auf der Platine bleibt
    shift([di], { x: left ? u[0] - 0.3 - d[2] : u[2] + 0.3 - d[0], y: Math.min(pin - 1 - pad, u[3] - 0.5 - d[3]) })
  }

  // 1. je Kanal: Klemme an die Kante, Schalter mit dem Ausgang zur Klemme davor
  const cols: { fis: number[]; k: number }[] = []
  st.channels.forEach((ch, k) => {
    const tf = fisOf(ch.term), qi = fi(ch.q)
    faceDown(tf)
    let tb = boxU(tf)
    shift(tf, { x: -tb[0], y: -tb[3] })
    bestTurn([qi], () => { const o1 = padC([qi], n => n === ch.out), o2 = padC([qi], n => n !== ch.out); return o1 && o2 ? o1.y - o2.y : 0 })
    tb = boxU(tf)
    const tp = padC(tf, n => n === ch.out)!, qp = padC([qi], n => n === ch.out)!, qb = footprintBox(b.footprints[qi])
    const di = st.fly?.[k] ? fi(st.fly[k]!) : -1, over = di >= 0 && flyOver(st)
    let top = tb[1] - tight
    if (over) {
      // quer über den beiden Stiften: Ausgang über Ausgang, Plus über Plus
      bestTurn([di], () => { const p1 = padC([di], n => n === ch.out), p2 = padC([di], n => n !== ch.out), t2 = padC(tf, n => n === st.bus); return p1 && p2 && t2 ? (p1.x - p2.x) * Math.sign(tp.x - t2.x) : 0 })
      const d = footprintBox(b.footprints[di]); shift([di], { x: (tb[0] + tb[2]) / 2 - (d[0] + d[2]) / 2, y: top - d[3] }); top -= d[3] - d[1] + 0.6
    }
    shift([qi], { x: tp.x - qp.x, y: top - qb[3] })
    if (di >= 0 && !over) beside(di, tf, ch.out)
    cols.push({ fis: [...tf, qi, ...(di >= 0 ? [di] : [])], k })
  })
  const inF = fisOf(st.input)
  faceDown(inF)
  { const ib = boxU(inF); shift(inF, { x: -ib[0], y: -ib[3] }) }
  const fqs = (st.feed?.refs ?? []).map(fi).filter(i => i >= 0)
  if (st.feed && fqs.length) {
    // Verpolschutz-MOSFETs in einer Reihe vor der Einspeiseklemme, Kühlfahnen zur Klemme
    const raw = st.feed.raw, ib = boxU(inF)
    let x = 0
    for (const qi of fqs) {
      bestTurn([qi], () => { const o1 = padC([qi], n => n === raw), o2 = padC([qi], n => n !== raw); return o1 && o2 ? o1.y - o2.y : 0 })
      const q = footprintBox(b.footprints[qi])
      shift([qi], { x: x - q[0], y: ib[1] - tight - q[3] }); x += q[2] - q[0] + 0.5
    }
    // Plus schalten: mittig über den Plus-Stiften; Minus schalten: auf der Plus-Seite, daneben bleibt Platz für die Masse-Zuleitung
    const p = padC(inF, n => n === raw)!, g0 = padC(inF, n => GND_RE.test(b.nets[n] ?? '')), w = x - 0.5
    const to = st.side === 'high' || !g0 ? p.x - w / 2 : g0.x < p.x ? (g0.x + p.x) / 2 + 0.2 : (g0.x + p.x) / 2 - 0.2 - w
    shift(fqs, { x: to, y: 0 })
    if (st.tvs && fi(st.tvs.ref) >= 0) { const ti = fi(st.tvs.ref); beside(ti, [...inF], raw); inF.push(ti) }
    inF.push(...fqs)
  }
  // Source-Reihe auf einer Linie: Die Schalter richten sich nach dem, der am weitesten von der Kante liegt
  if (st.side === 'high' && fqs.length) {
    const qs = [...cols.map(c => ({ i: fi(st.channels[c.k].q) })), ...fqs.map(i => ({ i }))], ys = qs.map(q => padC([q.i], n => n === st.bus)!.y), y0 = Math.min(...ys)
    qs.forEach((q, j) => shift([q.i], { x: 0, y: y0 - ys[j] }))
  }
  /** Platz links und rechts der Einspeisung für die Masse-Zuleitung (nur Minus-Schalter mit Verpolschutz) */
  const side0 = (): [number, number] => {
    if (st.side === 'high' || !fqs.length) return [0, 0]
    const g0 = padC(inF, n => GND_RE.test(b.nets[n] ?? '')), p = padC(inF, n => n === st.feed!.raw)!, u = boxU(inF), q = unite(fqs.map(i => footprintBox(b.footprints[i]))), W = feedTrunk(b, st) + 0.8
    const lane = 1.4
    return !g0 ? [0, 0] : g0.x < p.x ? [Math.max(0, u[0] - (q[0] - W)), Math.max(0, q[2] + lane - u[2])] : [Math.max(0, u[0] - (q[0] - lane)), Math.max(0, q[2] + W - u[2])]
  }
  const m = Math.floor(st.channels.length / 2)
  const order = [...cols.slice(0, m), { fis: inF, k: -1 }, ...cols.slice(m)]
  const pack = () => { let x = 0; for (const c of order) { const u = boxU(c.fis), [l, r] = c.k === -1 ? side0() : [0, 0]; shift(c.fis, { x: x + l - u[0], y: 0 }); x += l + u[2] - u[0] + r + gap } }
  pack()

  // 2. Steuerteil je Kanal hinter die Schiene (high) bzw. hinter den Schalter (low): schmalste Drehung, Gate-Seite zum Schalter
  const g = stageGeo(b, st)
  for (const c of cols) {
    const ch = st.channels[c.k], qi = fi(ch.q), cf = fisOf(ch.sw).filter(i => i !== qi && b.footprints[i].ref !== st.fly?.[c.k])
    if (!cf.length) continue
    const qNets = new Set(b.footprints[qi].pads.map(p => p.net).filter(n => n > 0 && n !== ch.out && n !== st.bus && !GND_RE.test(b.nets[n] ?? '')))
    bestTurn(cf, () => { const u = boxU(cf), gc = padC(cf, n => qNets.has(n)); return -Math.round((u[2] - u[0]) * 10) * 100 + (gc ? gc.y - (u[1] + u[3]) / 2 : 0) })
    const u = boxU(cf), col = boxU(c.fis)
    const top = g && st.side === 'high' ? g.band[1] - 1 : g?.gband ? g.gband[1] - 1 : footprintBox(b.footprints[qi])[1] - tight
    shift(cf, { x: (col[0] + col[2]) / 2 - (u[0] + u[2]) / 2, y: top - u[3] })
    c.fis.push(...cf)
  }
  // Gate-Beschaltung des Verpolschutzes hinter die Schiene über seine MOSFETs
  if (st.feed && fqs.length) {
    const cf = fisOf(st.feed.group).filter(i => !fqs.includes(i))
    if (cf.length) {
      bestTurn(cf, () => { const u = boxU(cf); return -Math.round((u[2] - u[0]) * 10) })
      const u = boxU(cf), q = unite(fqs.map(i => footprintBox(b.footprints[i])))
      const top = g && st.side === 'high' ? g.band[1] - 1 : g?.gband ? g.gband[1] - 1 : q[1] - tight
      shift(cf, { x: (q[0] + q[2]) / 2 - (u[0] + u[2]) / 2, y: top - u[3] })
      inF.push(...cf)
    }
  }
  pack()

  // 2b. Pufferkondensator ans Ende der Schiene: Plus-Pad in der Schiene (high: seitlich daneben, Plus zur Schiene;
  //     low: Plus-Pad über dem Streifen der Schiene unten, Masse-Pad zur Platinenmitte)
  if (st.cap && fi(st.cap.ref) >= 0) {
    const ci = fi(st.cap.ref), gc = stageGeo(b, { ...st, cap: undefined })
    if (gc) {
      const high = st.side === 'high'
      bestTurn([ci], () => { const p1 = padC([ci], n => n === st.bus), p2 = padC([ci], n => n !== st.bus); return p1 && p2 ? (high ? p2.x - p1.x : p1.y - p2.y) : 0 })
      const allB = boxU(order.flatMap(c => c.fis)), cb = boxU([ci]), p1 = padC([ci], n => n === st.bus)!
      const yc = high ? (gc.band[1] + gc.band[3]) / 2 : gc.band[1] + (gc.band[3] - gc.band[1] - (unite(gc.inPads)[3] - unite(gc.inPads)[1]) - 0.6) / 2
      shift([ci], { x: allB[2] + gap - cb[0], y: yc - p1.y })
      order.push({ fis: [ci], k: -2 })
    }
  }

  // 3. frei zu haltende Zone: von der Kante bis über die Schiene (dort entstehen die Flächen)
  const g2 = stageGeo(b, st), all = boxU(order.flatMap(c => c.fis))
  const reserve: Box[] = g2 && st.side === 'high' ? [[all[0], g2.band[1] - 0.3, all[2], all[3]]] : g2?.gband ? [[all[0], g2.gband[1] - 0.3, all[2], all[3]]] : []
  return { board: b, join: { groups: [st.input, ...(st.feed ? [st.feed.group] : []), ...st.channels.flatMap(c => [c.term, c.sw]), ...(st.cap ? [st.cap.group] : []), ...(st.feed && st.tvs ? [st.tvs.group] : [])], reserve, ...(o.side ? { side: o.side } : {}) } }
}

/** Leistungsflächen und ihre Verbindungs-Vias entfernen (vor dem Neuplatzieren). */
export function clearPowerCopper(board: Board): Board {
  let b = board
  const nets = new Set((b.pours ?? []).filter(p => p.firm).map(p => p.net))
  if (!nets.size) return b
  for (let i = (b.pours ?? []).length - 1; i >= 0; i--) if (b.pours![i].firm) b = removePour(b, i)
  return { ...b, vias: b.vias.filter(v => !(v.stitch && nets.has(v.net))) }
}
/** Masseflächen: Schraubklemmen voll anbinden (die Stege einer Wärmefalle wären für den Rückstrom die Engstelle). */
export function solidTerminals(board: Board): Board {
  if (!board.pours?.some(p => !p.firm && GND_RE.test(board.nets[p.net] ?? '') && p.connect === 'relief' && p.solidDrill === undefined)) return board
  return { ...board, pours: board.pours.map(p => !p.firm && GND_RE.test(board.nets[p.net] ?? '') && p.connect === 'relief' && p.solidDrill === undefined ? { ...p, solidDrill: SOLID_DRILL } : p) }
}

/**
 * Kupferflächen des Leistungsteils anlegen und füllen: Schiene, Zuleitung auf beiden Lagen mit Verbindungs-Vias, je Kanal
 * die Fläche vom Schalter zur Klemme. Vorhandene Leistungsflächen werden ersetzt. Erwartet die Anordnung aus
 * arrangePowerStage (beliebig gedreht – die Kante ergibt sich aus der Steckseite der Einspeiseklemme).
 */
export function powerCopper(board: Board, st: PowerStage): Board {
  let b = solidTerminals(clearPowerCopper(board))
  const g = stageGeo(b, st)
  if (!g) return b
  const mk = (layer: string, net: number, pts: Vec2[], priority: number): Pour => ({ ...newPour(b, layer, net, pts.map(g.toB)), connect: 'solid', minWidth: 0.3, priority, firm: true })
  const pours: Pour[] = []
  st.channels.forEach((c, k) => {
    // so breit wie die Spalte des Kanals: Die Fläche ist zugleich Kühlfläche des Schalters (Kühlfahne = Ausgang)
    const u = unite([...g.chOutQ[k], ...g.chOutT[k], ...g.chOutD[k]]), col = g.chCol[k]
    pours.push(mk('F.Cu', c.out, boxCorners([Math.min(u[0] - 0.4, col[0] + 0.2), u[1], Math.max(u[2] + 0.4, col[2] - 0.2), u[3] + 0.3]), 12))
  })
  // Freilaufdiode über der Klemme: Plus-Pad und Plus-Stift als eine Fläche, sonst schlösse die Ausgangsfläche das Pad ein
  if (flyOver(st)) st.channels.forEach((c, k) => {
    const d = b.footprints.find(f => f.ref === st.fly?.[k]), p = d?.pads.filter(p => p.net === st.bus).map(p => boxOfPts(padPoly(p).map(g.toL))) ?? []
    if (p.length) { const u = unite(p), v = unite([...p, ...g.chBus[k]]); pours.push(mk('F.Cu', st.bus, boxCorners([Math.min(u[0], v[0]) - 0.2, u[1] - 0.2, v[2] + 0.2, v[3] + 0.3]), 13)) }
  })
  const vias: Via[] = []
  /** Verbindungs-Vias im Rechteck a (Netz net), von der Mitte nach außen; n: nötige Zahl, höchstens das Doppelte wird gesetzt */
  const grid = (a: Box, net: number, n: number) => {
    const pitch = 1.6, nx = Math.max(1, Math.floor((a[2] - a[0]) / pitch) + 1), ny = Math.max(1, Math.floor((a[3] - a[1]) / pitch) + 1), cx = (a[0] + a[2]) / 2, cy = (a[1] + a[3]) / 2
    const spots: Vec2[] = []
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) spots.push({ x: cx + (i - (nx - 1) / 2) * pitch, y: cy + (j - (ny - 1) / 2) * pitch })
    spots.sort((p, q) => Math.abs(p.x - cx) + Math.abs(p.y - cy) - Math.abs(q.x - cx) - Math.abs(q.y - cy))
    for (const p of spots.slice(0, Math.max(n, Math.min(spots.length, n * 2)))) { const at = g.toB(p); vias.push({ at: { x: r2(at.x), y: r2(at.y) }, d: STAGE_VIA.d, drill: STAGE_VIA.drill, net, stitch: true }) }
  }
  if (g.feed && st.feed) {
    // Klemme → Kühlfahnen: oben über die ganze Reihe, unten ab den Stiften bis unter die Fahnen, dazwischen Vias
    const { raw: r, rawPins: p, fbus } = g.feed, inU = unite(g.inPads), tU = unite(g.feed.tabs.flat())
    pours.push(mk('F.Cu', st.feed.raw, [{ x: r[0], y: r[1] }, { x: r[2], y: r[1] }, { x: r[2], y: r[3] }, { x: p[2], y: r[3] }, { x: p[2], y: p[3] }, { x: p[0], y: p[3] }, { x: p[0], y: r[3] }, { x: r[0], y: r[3] }], 13))
    if (st.side === 'high') {
      pours.push(mk('B.Cu', st.feed.raw, boxCorners([p[0], tU[3] - 0.2, p[2], p[3]]), 13))
      grid([p[0] + 1, tU[3] + 0.8, p[2] - 1, Math.max(tU[3] + 0.8, inU[1] - 0.9)], st.feed.raw, Math.ceil(st.busAmps / 2 / viaCurrent(STAGE_VIA.drill) * 1.3))
      const [x0, y0, x1, y1] = g.band
      pours.push(mk('F.Cu', st.bus, boxCorners([x0, y0, x1, y1]), 11))
    } else if (fbus) {
      pours.push(mk('F.Cu', st.bus, boxCorners(fbus), 13))
      grid([fbus[0] + 1, fbus[1] + 0.8, fbus[2] - 1, fbus[1] + 2.4], st.bus, Math.ceil(st.busAmps / viaCurrent(STAGE_VIA.drill) * 1.2))
    }
  }
  if (st.side === 'high' && g.trunk) {
    const [x0, y0, x1, y1] = g.band, t = g.trunk
    // Schiene mit Zuleitung als ein Vieleck (T-Form): zwei Flächen desselben Netzes gälten nicht als verbunden
    pours.push(mk('F.Cu', st.bus, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: t[2], y: y1 }, { x: t[2], y: t[3] }, { x: t[0], y: t[3] }, { x: t[0], y: y1 }, { x: x0, y: y1 }], 11))
    pours.push(mk('B.Cu', st.bus, boxCorners(t), 11))
    // Verbindungs-Vias dort, wo die Zuleitung in die Schiene mündet: die Unterseite trägt etwa den halben Strom
    const need = Math.ceil(st.busAmps / 2 / viaCurrent(STAGE_VIA.drill) * 1.3), pitch = 1.6
    const nx = Math.max(1, Math.floor((t[2] - t[0] - 2) / pitch) + 1), ny = Math.max(1, Math.floor((y1 - y0 - 1.8) / pitch) + 1)
    const sx = (t[0] + t[2]) / 2 - (nx - 1) * pitch / 2, sy = (y0 + y1) / 2 - (ny - 1) * pitch / 2
    const spots: Vec2[] = []
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) spots.push({ x: sx + i * pitch, y: sy + j * pitch })
    // von der Mitte nach außen, höchstens das Doppelte des Nötigen
    spots.sort((p, q) => Math.abs(p.x - g.jun.x) + Math.abs(p.y - g.jun.y) - Math.abs(q.x - g.jun.x) - Math.abs(q.y - g.jun.y))
    for (const p of spots.slice(0, Math.max(need, Math.min(spots.length, need * 2)))) { const at = g.toB(p); vias.push({ at: { x: r2(at.x), y: r2(at.y) }, d: STAGE_VIA.d, drill: STAGE_VIA.drill, net: st.bus, stitch: true }) }
  } else if (st.side === 'low') {
    // Schiene über die Klemmenreihe; mit Verpolschutz samt dem Stück bis unter seine Source-Pads als ein Vieleck (zwei Flächen
    // desselben Netzes gälten nicht als verbunden)
    const [x0, y0, x1, y1] = g.band, f = g.feed?.fbus
    pours.push(mk('B.Cu', st.bus, f ? [{ x: Math.min(x0, f[0]), y: y0 }, { x: f[0], y: y0 }, { x: f[0], y: f[1] }, { x: f[2], y: f[1] }, { x: f[2], y: y0 }, { x: Math.max(x1, f[2]), y: y0 }, { x: Math.max(x1, f[2]), y: y1 }, { x: Math.min(x0, f[0]), y: y1 }] : boxCorners(g.band), 11))
    // Pufferkondensator: sein Plus-Pad liegt oben, die Schiene unten – kleine Fläche oben um das Pad mit Verbindungs-Vias
    const capF = st.cap ? b.footprints.find(f => f.ref === st.cap!.ref) : undefined
    const cp = capF ? capF.pads.filter(p => p.net === st.bus).map(p => boxOfPts(padPoly(p).map(g.toL))) : []
    if (cp.length) {
      const u = unite(cp), ym = (u[1] + u[3]) / 2
      pours.push(mk('F.Cu', st.bus, boxCorners([u[0] - 0.2, u[1] - 0.2, u[2] + 1.7, u[3] + 0.2]), 12))
      for (const dy of [-0.8, 0.8]) { const at = g.toB({ x: u[2] + 0.9, y: ym + dy }); vias.push({ at: { x: r2(at.x), y: r2(at.y) }, d: STAGE_VIA.d, drill: STAGE_VIA.drill, net: st.bus, stitch: true }) }
    }
    if (g.gnd !== undefined && g.gband && g.gtrunk) {
      const [x0, y0, x1, y1] = g.gband, t = g.gtrunk, f = g.feed?.fbus
      if (f && g.feed) {
        // (auf der anderen Seite bleibt eine 1,8 mm breite Gasse: dort kommt die Gate-Leitung heraus)
        // um die Source-Fläche des Verpolschutzes herum: oben durchgehend, neben den MOSFETs hinunter zum Massestift
        const n = f[1] - 0.4, left = t[2] <= g.feed.box[0], e = left ? g.feed.box[2] + 1.8 : g.feed.box[0] - 1.8
        const pts = left
          ? [{ x: x0, y: y0 }, { x: Math.max(x1, e), y: y0 }, ...(x1 > e + 0.5 ? [{ x: x1, y: y1 }, { x: e, y: y1 }] : []), { x: e, y: n }, { x: t[2], y: n }, { x: t[2], y: t[3] }, { x: t[0], y: t[3] }, { x: t[0], y: y1 }, { x: x0, y: y1 }]
          : [{ x: Math.min(x0, e), y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: t[2], y: y1 }, { x: t[2], y: t[3] }, { x: t[0], y: t[3] }, { x: t[0], y: n }, { x: e, y: n }, ...(x0 < e - 0.5 ? [{ x: e, y: y1 }, { x: x0, y: y1 }] : [])]
        pours.push(mk('F.Cu', g.gnd, pts, 11))
      } else pours.push(mk('F.Cu', g.gnd, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: t[2], y: y1 }, { x: t[2], y: t[3] }, { x: t[0], y: t[3] }, { x: t[0], y: y1 }, { x: x0, y: y1 }], 11))
    }
  }
  b = { ...b, pours: [...(b.pours ?? []), ...pours], vias: [...b.vias, ...vias], edited: true }
  return openEscapes(refillZones(b).board)
}

/**
 * Pads fremder Netze, die von Leistungsflächen eingeschlossen sind: Vom Pad aus erreicht eine Bahn der Mindestbreite weder
 * einen freien Via-Platz noch 4 mm Entfernung – ohne die Flächen aber schon. Kein Verlegen kann das lösen.
 */
export function walledPads(board: Board): { ref: string; pad: string; net: number; at: Vec2 }[] {
  const firm = board.zones.filter(z => z.filled && z.pour !== undefined && board.pours?.[z.pour]?.firm)
  if (!firm.length) return []
  const own = new Set(firm.map(z => z.net)), rules = rulesOf(board), via = { d: rules.viaDia, drill: rules.viaDrill }
  const near = (p: Vec2) => firm.some(z => z.polys.some(q => { const x = boxOfPts(q); return p.x > x[0] - 2 && p.x < x[2] + 2 && p.y > x[1] - 2 && p.y < x[3] + 2 }))
  const bare: Board = { ...board, zones: board.zones.filter(z => !firm.includes(z)) }
  const out: ReturnType<typeof walledPads> = []
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.type !== 'smd' || own.has(p.net) || p.net <= 0 || !near(p.at)) continue
    const l = board.copperLayers.findIndex(x => p.layers.includes(x)); if (l < 0) continue
    const area = { minX: Math.max(board.bbox.minX, p.at.x - 5), minY: Math.max(board.bbox.minY, p.at.y - 5), maxX: Math.min(board.bbox.maxX, p.at.x + 5), maxY: Math.min(board.bbox.maxY, p.at.y + 5), pitch: 0.05 }
    const free = (b: Board) => {
      const g = buildRouteGrid(b, p.net, rules.trackWidth, via, 1.5e6, true, area), m = g.blocked[l], N = g.nx * g.ny
      const s = Math.floor((p.at.y - g.y0) / g.pitch) * g.nx + Math.floor((p.at.x - g.x0) / g.pitch), seen = new Uint8Array(N), q = [s]; seen[s] = 1
      for (let h = 0; h < q.length; h++) {
        const c = q[h], x = c % g.nx, y = (c - x) / g.nx
        if (!g.viaBlocked![c] || Math.hypot((x - s % g.nx) * g.pitch, (y - Math.floor(s / g.nx)) * g.pitch) > 4) return true
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy, k = Y * g.nx + X; if (X < 0 || Y < 0 || X >= g.nx || Y >= g.ny || seen[k] || m[k]) continue; seen[k] = 1; q.push(k) }
      }
      return false
    }
    if (!free(board) && free(bare)) out.push({ ref: f.ref, pad: p.num, net: p.net, at: p.at })
  }
  return out
}
/** Leistungsflächen weglassen, die fremde Pads einschließen (die nächstgelegene zuerst): lieber eine Bahn als ein Pad ohne Weg. */
function openEscapes(board: Board): Board {
  let b = board
  for (let guard = 0; guard < 8; guard++) {
    const w = walledPads(b); if (!w.length) return b
    const dist = (q: Vec2[], p: Vec2) => { const x = boxOfPts(q); return Math.hypot(Math.max(x[0] - p.x, 0, p.x - x[2]), Math.max(x[1] - p.y, 0, p.y - x[3])) }
    const k = (b.pours ?? []).map((p, i) => ({ i, d: p.firm ? w.reduce((s, x) => s + dist(p.outline, x.at), 0) : Infinity })).sort((x, y) => x.d - y.d)[0]
    if (!k || k.d === Infinity) return b
    b = refillZones(removePour(b, k.i)).board
  }
  return b
}

/**
 * Strompfade des Leistungsteils nachmessen: freie Kupferbreite je Abschnitt gegen die nötige Breite nach IPC-2221
 * (10 K, Außenlage, Kupferdicke der Platine). Die Zuleitung zählt beide Lagen; die Unterseite nur so weit, wie die
 * Verbindungs-Vias tragen.
 */
export function powerPaths(board: Board, st: PowerStage, /** Masse-Rückweg mitmessen: über eine gefüllte Massefläche mehrere Sekunden je Kanal */ ground = true): PowerPath[] {
  const g = stageGeo(board, st)
  if (!g) return []
  const by = new Map(board.footprints.filter(f => f.ref).map(f => [f.ref, f] as const))
  const copper = (net: number, layer: string) => {
    const polys: Vec2[][] = [], holes: Vec2[][] = []
    for (const z of board.zones) if (z.net === net && z.layer === layer && z.filled) z.polys.forEach((p, i) => { polys.push(p); holes.push(...(z.holes?.[i] ?? [])) })
    for (const f of board.footprints) for (const p of f.pads) if (p.net === net && p.type !== 'np_thru' && (p.type === 'thru' || p.layers.includes(layer))) polys.push(padPoly(p))
    return { polys, holes }
  }
  const rect = (x: Box) => boxCorners(x).map(g.toB)
  const dot = (p: Vec2) => rect([p.x - 0.05, p.y - 0.05, p.x + 0.05, p.y + 0.05])
  const name = (n: number) => board.nets[n] ?? ''
  const out: PowerPath[] = []
  const add = (label: string, net: number, layer: string, amps: number, have: number) => {
    const need = stageNeed(board, layer, amps)
    out.push({ name: label, net: name(net), layer, amps: r2(amps), need: r2(need), have: r2(have), ok: have >= need - 0.05 })
  }
  const busLayer = st.side === 'high' ? 'F.Cu' : 'B.Cu', C = copper(st.bus, busLayer)
  const inP = g.inPads.map(rect), jun = [dot(g.jun)]
  if (g.feed && st.feed) {
    // Klemme → Verpolschutz (beide Lagen bei Plus-Schaltern), dann je Seite bis zur äußersten Kühlfahne
    const F = copper(st.feed.raw, 'F.Cu'), B = copper(st.feed.raw, 'B.Cu'), rj = [dot(g.feed.rj)], each = st.busAmps / st.feed.refs.length
    const vs = board.vias.filter(v => v.net === st.feed!.raw && v.stitch), viaCap = vs.reduce((s, v) => s + viaCurrent(v.drill), 0)
    const vy = vs.length ? Math.min(...vs.map(v => g.toL(v.at).y)) : 0, vx = vs.length ? vs.map(v => g.toL(v.at).x).reduce((s, x) => s + x, 0) / vs.length : 0
    const wB = vs.length ? Math.min(freeWidth(B.polys, B.holes, inP, [dot({ x: vx, y: vy })]), ipc2221Width(viaCap, thick(board, 'B.Cu'), 10, true)) : 0
    add(`Klemme → Verpolschutz${wB ? ' (beide Lagen)' : ''}`, st.feed.raw, 'F.Cu', st.busAmps, freeWidth(F.polys, F.holes, inP, rj) + wB)
    const ts = g.feed.tabs.map((t, i) => ({ t, i, x: midX(t) })), L = ts.filter(t => t.x < g.feed!.rj.x - 0.5), R = ts.filter(t => t.x > g.feed!.rj.x + 0.5)
    for (const [label, s] of [['links', L], ['rechts', R]] as const) if (s.length) {
      const far = [...s].sort((p, q) => Math.abs(q.x - g.feed!.rj.x) - Math.abs(p.x - g.feed!.rj.x))[0]
      add(`Verpolschutz ${label}`, st.feed.raw, 'F.Cu', each * s.length, freeWidth(F.polys, F.holes, rj, far.t.map(rect)))
    }
    if (g.feed.fbus) {
      const f = g.feed.fbus, D = copper(st.bus, 'B.Cu'), cap = board.vias.filter(v => v.net === st.bus && v.stitch && (p => p.x > f[0] && p.x < f[2] && p.y > f[1] && p.y < f[3])(g.toL(v.at))).reduce((s, v) => s + viaCurrent(v.drill), 0)
      add('Verpolschutz → Schiene (unten)', st.bus, 'B.Cu', st.busAmps, Math.min(freeWidth(D.polys, D.holes, [dot({ x: (f[0] + f[2]) / 2, y: f[1] + 2.9 })], [dot({ x: (f[0] + f[2]) / 2, y: (g.band[1] + g.jun.y) / 2 })]), ipc2221Width(cap, thick(board, 'B.Cu'), 10, true)))
    }
  } else if (st.side === 'high') {
    const B = copper(st.bus, 'B.Cu')
    const wF = freeWidth(C.polys, C.holes, inP, jun), wB = freeWidth(B.polys, B.holes, inP, jun)
    const viaCap = board.vias.filter(v => v.net === st.bus && v.stitch).reduce((s, v) => s + viaCurrent(v.drill), 0)
    const wBeff = Math.min(wB, viaCap > 0 ? ipc2221Width(viaCap, thick(board, 'B.Cu'), 10, true) : 0)
    add('Einspeisung → Schiene (beide Lagen)', st.bus, 'F.Cu', st.busAmps, wF + wBeff)
  }
  const from = st.side === 'high' ? jun : g.feed?.fbus ? [dot({ x: (g.feed.fbus[0] + g.feed.fbus[2]) / 2, y: (g.band[1] + g.jun.y) / 2 })] : inP
  for (const [label, ks, amps] of [['Schiene links', g.leftCh, g.left], ['Schiene rechts', g.rightCh, g.right]] as const) {
    if (!ks.length) continue
    // bis zum äußersten Kanal dieser Seite muss der Strom der ganzen Seite durch
    const far = outermost(ks, g.chBus, g.jun.x)
    add(label, st.bus, busLayer, amps, freeWidth(C.polys, C.holes, from, g.chBus[far].map(rect)))
    // die übrigen Kanäle der Seite nur melden, wenn ihr Anschluss an die Schiene den eigenen Strom nicht trägt
    for (const k of ks) if (k !== far) {
      const need = stageNeed(board, busLayer, st.channels[k].amps), w = freeWidth(C.polys, C.holes, from, g.chBus[k].map(rect), need)
      if (w < need - 0.05) add(`Schiene → ${st.channels[k].q}`, st.bus, busLayer, st.channels[k].amps, w)
    }
  }
  st.channels.forEach((c, k) => {
    const O = copper(c.out, 'F.Cu')
    add(`${by.get(c.q)?.ref ?? c.q} → Klemme`, c.out, 'F.Cu', c.amps, freeWidth(O.polys, O.holes, g.chOutQ[k].map(rect), g.chOutT[k].map(rect)))
  })
  // Masse-Rückweg: derselbe Strom muss zur Einspeisung zurück. low: über die Massefläche oben (Source → Einspeisung);
  // high: über die Massefläche unten (Massepin der Lastklemme → Massepin der Einspeisung). Gemessen wird nur, wo es
  // schon Massekupfer gibt (die Flächen über die ganze Platine entstehen erst nach dem Platzieren).
  if (ground && g.gnd !== undefined) {
    const gl = st.side === 'high' ? 'B.Cu' : 'F.Cu', gp = copper(g.gnd, gl).polys.slice(board.zones.filter(z => z.net === g.gnd && z.layer === gl && z.filled).reduce((s, z) => s + z.polys.length, 0))
    // gemessen wird höchstens bis zum 2,5-Fachen der nötigen Breite (mindestens 6 mm): Mehr Kupfer ändert das Urteil
    // nicht, und die Massefläche über die ganze Platine zu schrumpfen ist teuer
    const memo: WidthMemo = {}, gw = (from: Vec2[][], to: Vec2[][], amps: number, max = Math.max(6, Math.ceil(stageNeed(board, gl, amps) * 2.5))) => freeWidthNet(board, g.gnd!, gl, gp, from, to, max, memo)
    if (board.zones.some(z => z.net === g.gnd && z.layer === gl && z.filled)) {
      const gIn = g.gndIn.map(rect)
      let gFrom = gIn
      if (st.side === 'low' && g.gjun) {
        gFrom = [dot(g.gjun)]
        add('Masse → Einspeisung', g.gnd, gl, st.busAmps, gw(gIn, gFrom, st.busAmps))
      }
      const gx = st.side === 'low' && g.gjun ? g.gjun.x : midX(g.gndIn)
      for (const [label, ks, amps] of [['Masse links', g.leftCh, g.left], ['Masse rechts', g.rightCh, g.right]] as const) {
        if (!ks.length) continue
        const far = outermost(ks, g.chGnd, gx)
        add(label, g.gnd, gl, amps, gw(gFrom, g.chGnd[far].map(rect), amps))
        for (const k of ks) if (k !== far) {
          // hier zählt nur, ob es reicht: bis zur nötigen Breite messen (sonst Minuten bei acht Ausgängen)
          const need = stageNeed(board, gl, st.channels[k].amps), w = gw(gFrom, g.chGnd[k].map(rect), st.channels[k].amps, need)
          if (w < need - 0.05) add(`Masse → ${st.channels[k].q}`, g.gnd, gl, st.channels[k].amps, w)
        }
      }
    }
  }
  return out
}

/** Kupferfläche am Ausgang jedes Schalters in cm² (oben, samt Kühlfahne) – sie führt seine Verlustwärme ab. */
export function stageCooling(board: Board, st: PowerStage): { ref: string; cm2: number }[] {
  const area = (p: Vec2[]) => Math.abs(p.reduce((s, q, i) => { const n = p[(i + 1) % p.length]; return s + q.x * n.y - n.x * q.y }, 0)) / 2
  return st.channels.map(c => {
    let mm2 = 0
    for (const z of board.zones) if (z.net === c.out && z.layer === 'F.Cu' && z.filled) z.polys.forEach((p, i) => { mm2 += area(p) - (z.holes?.[i] ?? []).reduce((s, h) => s + area(h), 0) })
    return { ref: c.q, cm2: Math.round(mm2) / 100 }
  })
}

/** Kurztext zu einem Strompfad, z. B. „Schiene links (VIN_RAW): 12,3 A braucht 4,8 mm, vorhanden 5,6 mm". */
export const pathText = (p: PowerPath) => `${p.name} (${p.net}): ${String(p.amps).replace('.', ',')} A braucht ${p.need.toFixed(1).replace('.', ',')} mm, vorhanden ${p.have.toFixed(1).replace('.', ',')} mm`
