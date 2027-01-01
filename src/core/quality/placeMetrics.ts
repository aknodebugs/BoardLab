// Kennzahlen der Anordnung: Stehen Kleinteile am Pin, Schutz am Stecker, Stecker an der Kante, ist der Platz genutzt?
// Gilt auch vor dem Verlegen (nur Lage der Bauteile und Netze). Zielbereiche: Richtwerte aus der Verteilung menschlicher
// Platinen (Messung vom 25.12.2026), keine Norm. Netze und Teilearten werden an Namen und Bauform erkannt.
import { netShown } from '../netNames'
import { BoardMemo } from '../memo'
import { converters } from '../design/switchNode'
import type { Board, Footprint, Vec2 } from '../model'
import { distToSegment, pointInPoly, polyArea } from '../geom'
import { isRectBoard } from '../schematic/toBoard'
import { parseFarad } from '../circuit/values'
import { bodyBox } from '../edit/edit'
import { textBox } from '../edit/labels'
import { isConnector } from '../design/place'
import { padRoles, regulatorNets } from '../review/voltages'
import { boxesMeet, boxGap, clean, crosses, D, de, median, metric, mid, netInfo, padBox, r2, type Box, type Metric, type NetPad, type Spot } from './common'

/** Stützkondensator eines Bausteins an einer Schiene: Luftlinie Pad-Rand zu Pad-Rand am günstigsten Pin */
export interface DecapPlace { ref: string; pad: string; net: string; at: Vec2; cap: string; gap: number }
export interface PlaceMetrics {
  decap: Metric; decapNear: Metric
  /** Bausteinschienen ganz ohne Kondensator im Netz */
  decapNone: Metric
  protect: Metric; cohesion: Metric
  /** Freilaufdiode bis zum Schalter oder zur Klemme (schlechteste) */
  flyback: Metric
  /** Versorgungsstecker bis zum ersten Teil im Strompfad (schlechtester) */
  powerIn: Metric
  /** Stecker mit Text im Druck neben dem Bezeichner, z. B. „24 V" oder „SDA" */
  conLabels: Metric
  crossings: Metric; airLength: Metric
  aligned: Metric; skewed: Metric
  edge: Metric; buttons: Metric
  fill: Metric; empty: Metric
  refsHidden: Metric; holes: Metric; labels: Metric
  decaps: DecapPlace[]
  /** davon Ein- und Ausgangskondensatoren von Schaltwandlern */
  powerCaps: DecapPlace[]
  parts: number
}
const PROTECT = /USBLC|TVS|\bESD|SMBJ|SMAJ|SMCJ|SMF\d|PESD|TPD\dE|SP05|PRTR|SRV05|NUP\d|CDSOT|LESD|SM712|PSM712/i
/** Bausteine, die an ihrer Versorgung keinen eigenen Kondensator brauchen */
const NO_DECAP = /OPTO|PC8\d7|EL8\d7|LTV|MOC30|ULN2\d{3}|TL431/i
/** Schutzbauteile, Optokoppler und Treiberfelder: kein eigener Stützkondensator nötig */
export const NO_OWN_CAP = new RegExp(`${PROTECT.source}|${NO_DECAP.source}`, 'i')
/** Rückführung, Freigabe und Meldeausgänge hängen oft an der Versorgung, ziehen aber keinen Strom */
const SENSE_PIN = /^(V?FB\d?|V?SENSE|V?SNS|N?EN\w*|SHDN|ON|OFF|PG|PGOOD|MODE|SYNC|ILIM|SS|RT|ADJ|CE|OE|WP|HOLD|RESET|N?RST|BOOT\d?|A\d)$/i
/** Portpins eines Controllers messen oder schalten eine Schiene, sie werden nicht daraus versorgt */
const PORT_PIN = /^(P[A-K]\d|GPIO\d|IO\d|GP\d|AIN|ADC|AN\d)/i
/** Ausgang der eigenen Bezugsspannung: Ob dort ein Kondensator hingehört, sagt nur das Datenblatt */
const REF_PIN = /^V?REF(OUT)?$/i
/** Ab diesem Abstand (mm) steht ein Kabelstecker nicht mehr an der Kante. Stehende Stecker und Schraubklemmen sitzen üblich 2 bis 4 mm dahinter (Richtwert) */
const EDGE_MAX = 5
const isCap = (f: Footprint) => /^C\d/i.test(f.ref) && f.pads.length === 2
const centre = (f: Footprint): Vec2 => { const n = f.pads.length || 1; return f.pads.length ? { x: f.pads.reduce((s, p) => s + p.at.x, 0) / n, y: f.pads.reduce((s, p) => s + p.at.y, 0) / n } : f.at }
const mod = (a: number, m: number) => ((a % m) + m) % m

const cache = new BoardMemo<PlaceMetrics>()
/** Kennzahlen der Anordnung. Dasselbe Board-Objekt wird nur einmal gerechnet. Wer Bahnen oder Teile ändert, muss (wie überall) ein neues Board-Objekt übergeben. */
export function placeMetrics(board: Board): PlaceMetrics {
  const old = cache.get(board); if (old) return old
  const { ground, rails, pads } = netInfo(board), name = (n: number) => netShown(board, n)
  const fps = board.footprints.filter(f => f.pads.some(p => p.net > 0)), boxes = new Map<NetPad, Box>()
  const pb = (x: NetPad) => { let b = boxes.get(x); if (!b) boxes.set(x, b = padBox(x.p)); return b }
  const of = new Map<Footprint, NetPad[]>(); for (const l of pads.values()) for (const x of l) { const a = of.get(x.f); if (a) a.push(x); else of.set(x.f, [x]) }
  const nets = (f: Footprint) => new Set((of.get(f) ?? []).map(x => x.p.net)), conns = fps.filter(isConnector), connSet = new Set(conns)
  const text = (f: Footprint) => `${f.value} ${f.lib}`

  // ---------- Stützkondensatoren (auch an Modulen und Reglern) ----------
  const caps = new Map<number, NetPad[]>()
  for (const f of fps) { const xs = of.get(f) ?? []; if (f.dnp || !isCap(f) || xs.length !== 2 || !xs.some(x => ground.has(x.p.net)) || (parseFarad(f.value) ?? 1e-7) < 1e-8) continue; const x = xs.find(x => !ground.has(x.p.net)); if (x) { const l = caps.get(x.p.net); if (l) l.push(x); else caps.set(x.p.net, [x]) } }
  // Kondensator zwischen zwei Schienen, z. B. Treiberspannung gegen die negative Schiene: Für einen Baustein an beiden ist das die Stütze
  const spans: { c: Footprint; xs: NetPad[] }[] = []
  for (const f of fps) { const xs = of.get(f) ?? []; if (!f.dnp && isCap(f) && xs.length === 2 && xs[0].p.net !== xs[1].p.net && xs.every(x => rails.has(x.p.net)) && (parseFarad(f.value) ?? 1e-7) >= 1e-8) spans.push({ c: f, xs }) }
  const isRail = (n: number) => rails.has(n) || (caps.get(n)?.length ?? 0) >= 3
  const decaps: DecapPlace[] = [], none: Spot[] = []; let railPins = 0
  for (const u of fps) {
    if (!/^(U|IC|A|MOD|M)\d/i.test(u.ref) || u.dnp || u.pads.length < 5 || connSet.has(u) && !/^(U|IC)/i.test(u.ref) || PROTECT.test(text(u)) || NO_DECAP.test(text(u))) continue
    const roles = padRoles(board, u), xs = (of.get(u) ?? []).filter(x => ![SENSE_PIN, PORT_PIN].some(re => re.test((roles.get(x.p.num) ?? '').replace(/[~{}/]/g, '')))); if (!xs.some(x => ground.has(x.p.net))) continue
    for (const net of new Set(xs.map(x => x.p.net))) {
      if (ground.has(net) || !isRail(net)) continue
      railPins++; const own = xs.filter(x => x.p.net === net), cs = [...(caps.get(net) ?? []), ...spans.flatMap(s => { const x = s.xs.find(x => x.p.net === net), o = s.xs.find(x => x.p.net !== net); return x && o && u.pads.some(p => p.net === o.p.net) ? [x] : [] })]
      // Bezugsspannung, eine Schiene mit kleinem HF-Kondensator und ein Netz, an dem außer diesem Anschluss nur ein Teil hängt (Ausgang des Bausteins): kein fehlender Kondensator
      if (!cs.length && (own.every(x => REF_PIN.test(roles.get(x.p.num) ?? '')) || (pads.get(net)?.length ?? 0) <= own.length + 1 || (pads.get(net) ?? []).some(x => isCap(x.f) && !x.f.dnp))) { railPins--; continue }
      if (!cs.length) { none.push({ at: own[0].p.at, refs: [u.ref], net: name(net), value: 1, text: `${u.ref}: kein Kondensator an ${name(net)}` }); continue }
      let best: DecapPlace | null = null
      for (const p of own) for (const c of cs) { const gap = boxGap(pb(p), pb(c)); if (!best || gap < best.gap) best = { ref: u.ref, pad: p.p.num, net: name(net), at: p.p.at, cap: c.f.ref, gap } }
      if (best) decaps.push(best)
    }
  }
  // Abwärtswandler: die großen Kondensatoren gehören an den Eingangspin und an den Ausgang der Spule, nicht irgendwo auf die Schiene
  const powerCaps: DecapPlace[] = []
  for (const c of converters(board)) for (const [f, net, pads] of [[c.ic, c.in, c.inPads], [c.coil, c.out, c.outPads]] as const) {
    let best: DecapPlace | null = null
    for (const p of pads) for (const x of caps.get(net) ?? []) if ((parseFarad(x.f.value) ?? 0) >= 2e-6) { const gap = boxGap(padBox(p), pb(x)); if (!best || gap < best.gap) best = { ref: f.ref, pad: p.num, net: name(net), at: p.at, cap: x.f.ref, gap } }
    if (best) powerCaps.push(best)
  }
  decaps.push(...powerCaps)
  decaps.sort((a, b) => b.gap - a.gap)

  // ---------- Schutzbauteil am Stecker, Kleinteil am Partner ----------
  // Bei großen Klemmen liegt das Pad tief im Gehäuse: Direkt daneben (Abstand der Körper) ist so nah, wie es geht
  const protect: Spot[] = [], coh: Spot[] = []
  for (const f of fps) if (!connSet.has(f) && PROTECT.test(text(f))) {
    let d = Infinity, at = f.at, ref = '', net = 0
    for (const x of of.get(f) ?? []) if (!ground.has(x.p.net)) for (const y of pads.get(x.p.net) ?? []) if (connSet.has(y.f)) { const g = Math.min(boxGap(pb(x), pb(y)), 1 + Math.max(0, boxGap(bodyBox(f), bodyBox(y.f)))); if (g < d) { d = g; at = x.p.at; ref = y.f.ref; net = x.p.net } }
    if (d < Infinity) protect.push({ at, refs: [f.ref, ref], net: name(net), value: r2(d), text: `${f.ref} liegt ${de(d)} mm vom Stecker ${ref} entfernt` })
  }
  const small = fps.filter(f => f.pads.length <= 3 && !connSet.has(f) && !/^(TP|FID|H)\d/i.test(f.ref))
  for (const f of small) {
    let d = Infinity, at = f.at, ref = '', net = 0
    for (const x of of.get(f) ?? []) { const l = pads.get(x.p.net) ?? []; if (ground.has(x.p.net) || isRail(x.p.net) || l.length < 2 || l.length > 4) continue; for (const y of l) if (y.f !== f) { const g = boxGap(pb(x), pb(y)); if (g < d) { d = g; at = x.p.at; ref = y.f.ref; net = x.p.net } } }
    if (d < Infinity) coh.push({ at, refs: [f.ref, ref], net: name(net), value: r2(d), text: `${f.ref} liegt ${de(d)} mm von ${ref} entfernt (${name(net)})` })
  }

  // ---------- Strompfad: Freilaufdiode am Schalter, erstes Teil am Versorgungsstecker ----------
  const fly: Spot[] = [], entry: Spot[] = [], gapTo = (x: NetPad, l: NetPad[]) => l.reduce<{ d: number; y?: NetPad }>((m, y) => { const d = boxGap(pb(x), pb(y)); return d < m.d ? { d, y } : m }, { d: Infinity })
  for (const f of fps) if (/^(D|CR)\d/i.test(f.ref) && f.pads.length === 2 && !/LED/i.test(text(f)) && !PROTECT.test(text(f))) for (const x of of.get(f) ?? []) {
    const l = pads.get(x.p.net) ?? []; if (ground.has(x.p.net) || isRail(x.p.net) || !l.some(y => /^(Q|T)\d/i.test(y.f.ref)) || !l.some(y => connSet.has(y.f))) continue
    const { d, y } = gapTo(x, l.filter(y => y.f !== f && (/^(Q|T)\d/i.test(y.f.ref) || connSet.has(y.f)))); if (y) fly.push({ at: x.p.at, refs: [f.ref, y.f.ref], net: name(x.p.net), value: r2(d, 1), text: `Freilaufdiode ${f.ref} liegt ${de(d)} mm von ${y.f.ref} entfernt` })
  }
  // Display-, Fühler- und Busanschlüsse geben die Schiene nur weiter: Dort kommt keine Versorgung herein, die man am Stecker schützen müsste
  const busPin = (n: number) => /^(SDA|SCL|MISO|MOSI|SCK|CS|DATA|LED_DATA|SD_|ISP_|TX|RX|TXD|RXD)/i.test(name(n).replace(/^.*\//, ''))
  const feed = (n: number) => /^(\+?\d+V\d*|V(IN|BAT|CC|SYS|M|SUP|DC|PP)|\+?BAT|DC[_ ]?IN|PWR|SUPPLY)|IN_RAW|VIN|24V|12V/i.test(name(n).replace(/^.*\//, ''))
  // Was ein Regler der Platine erzeugt, geht an der Klemme hinaus: Dort gehört kein Eingangsschutz hin
  const made = new Set(fps.filter(f => /^(U|IC|VR)\d/i.test(f.ref)).flatMap(f => regulatorNets(board, f, n => ground.has(n))?.out ?? []))
  for (const f of conns) if (!/USB/i.test(text(f)) && !(of.get(f) ?? []).some(x => busPin(x.p.net)) && (of.get(f)?.length ?? 0) <= 4 && (of.get(f) ?? []).some(x => ground.has(x.p.net))) for (const x of of.get(f) ?? []) {
    if (!feed(x.p.net) || made.has(x.p.net)) continue
    const { d, y } = gapTo(x, (pads.get(x.p.net) ?? []).filter(y => !connSet.has(y.f))); if (y) entry.push({ at: x.p.at, refs: [f.ref, y.f.ref], net: name(x.p.net), value: r2(d, 1), text: `${f.ref} (${name(x.p.net)}): Das erste Teil ${y.f.ref} liegt ${de(d, 0)} mm entfernt` })
  }

  // ---------- Luftlinien ohne Masse ----------
  const air: { n: number; a: NetPad; b: NetPad; l: number }[] = []
  for (const [n, xs] of pads) {
    if (ground.has(n) || xs.length < 2 || xs.length > 200) continue
    const d = xs.map((x, i) => i ? D(x.p.at, xs[0].p.at) : 0), par = xs.map(() => 0), done = xs.map((_, i) => !i)
    for (let k = 1; k < xs.length; k++) {
      let m = -1; for (let i = 0; i < xs.length; i++) if (!done[i] && (m < 0 || d[i] < d[m])) m = i
      done[m] = true; if (d[m] > 0.01) air.push({ n, a: xs[par[m]], b: xs[m], l: d[m] })
      for (let i = 0; i < xs.length; i++) if (!done[i]) { const e = D(xs[i].p.at, xs[m].p.at); if (e < d[i]) { d[i] = e; par[i] = m } }
    }
  }
  let cross = 0; const hits = new Array<number>(air.length).fill(0), many = air.length > 3000
  if (!many) for (let i = 0; i < air.length; i++) for (let j = i + 1; j < air.length; j++) if (air[i].n !== air[j].n && crosses(air[i].a.p.at, air[i].b.p.at, air[j].a.p.at, air[j].b.p.at)) { cross++; hits[i]++; hits[j]++ }
  const airSpot = (i: number, value: number, t: string): Spot => { const e = air[i]; return { at: mid(e.a.p.at, e.b.p.at), refs: [...new Set([e.a.f.ref, e.b.f.ref])], net: name(e.n), value: r2(value, 1), text: `${name(e.n)} ${e.a.f.ref} – ${e.b.f.ref}: ${t}` } }
  const order = air.map((_, i) => i), airLen = air.reduce((s, e) => s + e.l, 0)

  // ---------- Ausrichtung, Kante, Fläche ----------
  const cs = small.map(f => ({ f, c: centre(f), r: mod(f.rot, 180) }))
  const lonely = cs.filter(a => !cs.some(z => z !== a && z.f.side === a.f.side && Math.abs(z.r - a.r) < 0.5 && D(z.c, a.c) <= 10 && (Math.abs(z.c.x - a.c.x) < 0.051 || Math.abs(z.c.y - a.c.y) < 0.051)))
  const skew = fps.filter(f => { const a = mod(f.rot, 90); return a > 0.5 && a < 89.5 })
  const bb = board.bbox, body = new Map(board.footprints.map(f => [f, bodyBox(f)] as const)), free = !!board.outline[0]?.length && !isRectBoard(board), edgeGap = (z: Box) => {
    if (!free) return Math.max(0, Math.min(z[0] - bb.minX, z[1] - bb.minY, bb.maxX - z[2], bb.maxY - z[3]))
    // Umriss mit Armen oder Ausschnitten: Abstand zur wirklichen Kante (auch zum Rand eines Motorhalters, dorthin führt das Kabel)
    const pts = [[z[0], z[1]], [z[2], z[1]], [z[2], z[3]], [z[0], z[3]], [(z[0] + z[2]) / 2, z[1]], [(z[0] + z[2]) / 2, z[3]], [z[0], (z[1] + z[3]) / 2], [z[2], (z[1] + z[3]) / 2]]
    return Math.min(...pts.map(([x, y]) => pointInPoly(x, y, board.outline[0]) ? Math.min(...board.outline.flatMap(l => l.map((p, i) => distToSegment({ x, y }, p, l[(i + 1) % l.length])))) : 0))
  }
  // Steckverbinder mit Kabel gehören an die Kante; Stiftleisten im Innern sind oft Absicht (Programmieren, Aufsteckmodul)
  const cable = conns.filter(f => !/^Module:/i.test(f.lib) && !/PinHeader|PinSocket|Header|TestPoint|Socket_Strip/i.test(f.lib + ' ' + (f.props.FootprintId ?? '')))
  const far = cable.map(f => ({ f, d: edgeGap(body.get(f)!) })).filter(x => x.d > EDGE_MAX)
  const keys = fps.filter(f => /^(SW|S|BTN|KEY)\d/i.test(f.ref) && /SW|BUTTON|TACT|KEY|PUSH/i.test(text(f))), keyFar = keys.map(f => ({ f, d: edgeGap(body.get(f)!) })).filter(x => x.d > 5)
  const A = Math.max(1, Math.abs(polyArea(board.outline[0] ?? [])) - board.outline.slice(1).reduce((s, l) => s + Math.abs(polyArea(l)), 0)), all = [...body.values()]
  const hole = emptyRect(board, all, A)
  // ---------- Druck ----------
  const refs = board.footprints.flatMap(f => f.texts.filter(t => /SilkS/.test(t.layer) && (t.text === f.ref || /REF\*\*|REFERENCE/.test(t.text))).map(t => { const z = textBox(t); return { f, front: t.layer.startsWith('F'), z: [z.minX, z.minY, z.maxX, z.maxY] as Box } }))
  const hidden: Spot[] = []
  for (const r of refs) {
    const front = (f: Footprint) => f.side === 'top', pad = board.footprints.find(f => boxesMeet(r.z, grow(body.get(f)!, 0.5)) && f.pads.some(p => (p.type !== 'smd' || front(f) === r.front) && boxesMeet(r.z, padBox(p)))), under = pad ? undefined : board.footprints.find(f => f !== r.f && front(f) === r.front && boxesMeet(r.z, body.get(f)!))
    if (pad || under) hidden.push({ at: { x: (r.z[0] + r.z[2]) / 2, y: (r.z[1] + r.z[3]) / 2 }, refs: [r.f.ref], value: 1, text: pad ? `Bezeichner ${r.f.ref} liegt auf einem Pad von ${pad.ref}` : `Bezeichner ${r.f.ref} liegt unter ${under!.ref}` })
  }
  // Stecker, an die jemand etwas anschließt: ohne Text daneben ist die Belegung nur im Schaltplan zu finden (USB erklärt sich selbst)
  const words = [...board.texts, ...board.footprints.flatMap(f => f.texts.filter(t => t.text !== f.ref && t.text !== f.value))].filter(t => /SilkS/.test(t.layer) && /[A-Za-z0-9+]/.test(t.text) && !/REF\*\*|REFERENCE|\$\{/.test(t.text) && !/^[A-Z]{1,3}\d+$/.test(t.text.trim())).map(textBox)
  const plugs = conns.filter(f => /^(J|P|X|K|CN|CON|KL)/i.test(f.ref) && !/^Module:/i.test(f.lib) && (of.get(f)?.length ?? 0) >= 2 && !/USB|SMA|RJ45|SD_?CARD/i.test(text(f))), mute = plugs.filter(f => { const z = grow(body.get(f)!, 3); return !words.some(t => boxesMeet(z, [t.minX, t.minY, t.maxX, t.maxY])) })
  const holes = board.footprints.filter(f => /MountingHole/i.test(f.lib + (f.props.FootprintId ?? '')) || f.pads.length === 1 && (f.pads[0].drill?.d ?? 0) >= 2.4).length
  const n = air.length, byGap = (x: { f: Footprint; d: number }[], t: (r: string, d: string) => string): Spot[] => x.sort((a, b) => b.d - a.d).map(({ f, d }) => ({ at: centre(f), refs: [f.ref], value: r2(d, 1), text: t(f.ref, de(d)) }))
  const spots = (a: Spot[], over: number) => [...a].sort((x, y) => y.value - x.value).filter(s => s.value > over)
  const out: PlaceMetrics = {
    decap: metric('Stützkondensator bis Pin (Mitte)', 'mm', median(decaps.map(d => d.gap)), { max: 1.5 }, decaps.length, decaps.filter(d => d.gap > 1.5).map(d => ({ at: d.at, refs: [d.cap, d.ref], net: d.net, value: r2(d.gap), text: `${d.cap} liegt ${de(d.gap)} mm von ${d.ref}.${d.pad} (${d.net}) entfernt` }))),
    decapNear: metric('Schienen mit Kondensator bis 3 mm', '%', 100 * decaps.filter(d => d.gap <= 3).length / (decaps.length || 1), { min: 80 }, decaps.length),
    decapNone: metric('Schienen ohne Kondensator', '', none.length, { max: 0 }, railPins, none),
    protect: metric('Schutzbauteil bis Stecker', 'mm', Math.max(0, ...protect.map(p => p.value)), { max: 3 }, protect.length, spots(protect, 3)),
    flyback: metric('Freilaufdiode bis Schalter oder Klemme', 'mm', Math.max(0, ...fly.map(p => p.value)), { max: 5 }, fly.length, spots(fly, 5)),
    powerIn: metric('Versorgungsstecker bis zum ersten Teil', 'mm', Math.max(0, ...entry.map(p => p.value)), { max: 10 }, entry.length, spots(entry, 10)),
    conLabels: metric('Stecker mit Beschriftung', '%', 100 * (plugs.length - mute.length) / (plugs.length || 1), { min: 100 }, plugs.length, mute.map(f => ({ at: centre(f), refs: [f.ref], value: 1, text: `${f.ref}: Im Druck steht nicht, was wo angeschlossen wird` }))),
    cohesion: metric('Kleinteil bis Partner (Mitte)', 'mm', median(coh.map(c => c.value)), { max: 1.7 }, coh.length, spots(coh, 4)),
    crossings: metric('Überkreuzte Luftlinien je Verbindung', '', cross / (n || 1), { max: 0.5 }, many ? 0 : n, [...order].sort((i, j) => hits[j] - hits[i]).filter(i => hits[i] > 2).slice(0, 8).map(i => airSpot(i, hits[i], `kreuzt ${hits[i]} andere Verbindungen`))),
    airLength: metric('Luftlinie je Verbindung, auf die Teiledichte bezogen', '', n ? airLen / n / Math.sqrt(A / fps.length) : 0, { max: 1.1 }, n, [...order].sort((i, j) => air[j].l - air[i].l).filter(i => air[i].l > 15).slice(0, 8).map(i => airSpot(i, air[i].l, `${de(air[i].l, 0)} mm Luftlinie`))),
    aligned: metric('Kleinteile in einer Reihe mit Nachbarn', '%', 100 * (cs.length - lonely.length) / (cs.length || 1), { min: 45 }, cs.length, lonely.map(a => ({ at: a.c, refs: [a.f.ref], value: 1, text: `${a.f.ref} steht mit keinem Nachbarn in einer Reihe` }))),
    skewed: metric('Schief gedrehte Teile', '', skew.length, {}, fps.length, skew.map(f => ({ at: centre(f), refs: [f.ref], value: r2(mod(f.rot, 90), 1), text: `${f.ref} ist um ${de(mod(f.rot, 90))}° schief gedreht` }))),
    edge: metric('Kabelstecker an der Kante', '%', 100 * (cable.length - far.length) / (cable.length || 1), { min: 100 }, cable.length, byGap(far, (r, d) => `${r} liegt ${d} mm von der Kante entfernt`)),
    buttons: metric('Taster höchstens 5 mm von der Kante', '%', 100 * (keys.length - keyFar.length) / (keys.length || 1), {}, keys.length, byGap(keyFar, (r, d) => `${r} liegt ${d} mm von der Kante entfernt`)),
    fill: metric('Belegte Fläche', '%', 100 * all.reduce((s, z) => s + (z[2] - z[0]) * (z[3] - z[1]), 0) / A, { min: 35 }, fps.length),
    empty: metric('Größtes leeres Rechteck', '%', 100 * hole.share, { max: 10 }, fps.length, hole.share > 0.1 ? [{ at: hole.at, refs: [], value: r2(100 * hole.share, 0), text: `${de(hole.w, 0)} × ${de(hole.h, 0)} mm ohne Bauteile` }] : []),
    refsHidden: metric('Verdeckte Bezeichner', '%', 100 * hidden.length / (refs.length || 1), { max: 10 }, refs.length, hidden),
    holes: metric('Befestigungslöcher', '', holes, {}, 1),
    labels: metric('Freie Texte im Druck', '', board.texts.filter(t => /SilkS/.test(t.layer) && t.text.trim()).length, { min: 1 }, 1),
    decaps, powerCaps, parts: fps.length
  }
  cache.set(board, out)
  return out
}
const grow = (b: Box, d: number): Box => [b[0] - d, b[1] - d, b[2] + d, b[3] + d]
/** Größtes achsparalleles Rechteck ohne Bauteil (Körper + 0,5 mm), auf höchstens 160 Rasterfelder je Seite genau */
export function emptyRect(board: Board, bodies: Box[], area: number): { share: number; at: Vec2; w: number; h: number } {
  const bb = board.bbox, W = bb.maxX - bb.minX, H = bb.maxY - bb.minY, st = Math.max(0.5, Math.sqrt(W * H) / 160), nx = Math.floor(W / st), ny = Math.floor(H / st)
  if (!(nx > 0 && ny > 0) || nx * ny > 1e6) return { share: 0, at: { x: bb.minX, y: bb.minY }, w: 0, h: 0 }
  const occ = new Uint8Array(nx * ny)
  for (const z of bodies) for (let j = Math.max(0, Math.floor((z[1] - 0.5 - bb.minY) / st)), J = Math.min(ny, Math.ceil((z[3] + 0.5 - bb.minY) / st)); j < J; j++) occ.fill(1, j * nx + Math.max(0, Math.floor((z[0] - 0.5 - bb.minX) / st)), Math.max(j * nx, j * nx + Math.min(nx, Math.ceil((z[2] + 0.5 - bb.minX) / st))))
  // was keine Platine ist (zwischen den Armen, in Ausschnitten), ist auch keine ungenutzte Fläche
  if (board.outline[0]?.length && !isRectBoard(board)) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = bb.minX + (i + 0.5) * st, y = bb.minY + (j + 0.5) * st; if (!pointInPoly(x, y, board.outline[0]) || board.outline.slice(1).some(l => pointInPoly(x, y, l))) occ[j * nx + i] = 1 }
  let best = 0, at = { x: 0, y: 0 }, w = 0, h = 0; const up = new Array<number>(nx).fill(0)
  for (let j = 0; j < ny; j++) {
    const stack: number[] = []
    for (let i = 0; i <= nx; i++) {
      if (i < nx) up[i] = occ[j * nx + i] ? 0 : up[i] + 1
      const v = i < nx ? up[i] : 0
      while (stack.length && up[stack[stack.length - 1]] >= v) {
        const k = stack.pop()!, l = stack.length ? stack[stack.length - 1] + 1 : 0, a = up[k] * (i - l)
        if (a > best) { best = a; w = (i - l) * st; h = up[k] * st; at = { x: bb.minX + (l + i) / 2 * st, y: bb.minY + (j + 1 - up[k] / 2) * st } }
      }
      if (i < nx) stack.push(i)
    }
  }
  return { share: best * st * st / area, at, w, h }
}
