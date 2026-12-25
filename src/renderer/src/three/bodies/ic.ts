// Halbleitergehäuse: SO/QFP/QFN/BGA, DIP, Leistungsgehäuse mit Kühlfahne, Metallgehäuse.
import type { Vec2 } from '@core/model'
import { arc, circle, corner, P, paint, type Paint, type V3 } from './kit'
import { clamp, dot, edges, facing, isPin1, jLeads, joint, leads, leadWidth, leg, legs, mark, marking, mean, rawPads, rowsAlongX, sideOf, type Part, type Pin, type View } from './part'

// ---------- SMD mit Beinen ----------

export function gullwing(p: Part): void {
  const { L, D, H, pk } = p
  if (pk.style === 'transformer') return smdTransformer(p)
  if (pk.style === 'tab' && H < 1.75 && p.pins.every(q => sideOf(q, L, D).out < Math.max(L, D))) return sot89(p)
  const lift = pk.style === 'jlead' ? Math.min(0.6, H * 0.15) : Math.min(0.12, H * 0.08), dip = pk.style === 'dip'
  if (pk.style === 'jlead' && Math.abs(L - D) < 2 && p.pins.length > 16) {
    // PLCC: Ecke von Anschluss 1 abgeschrägt
    const s = p.flip ? 1 : -1, c = Math.min(L, D) * 0.07, cut: [number, number, number, number] = s < 0 ? [c, 0.3, 0.3, 0.3] : [0.3, 0.3, 0.3, c]
    p.k.slab(P.epoxy, corner(L, D, cut), lift, H * 0.52); p.k.slab(P.epoxy, corner(L - 0.3, D - 0.3, cut), H * 0.5, H, { top: 0.1 })
  } else p.k.mold(P.epoxy, L, D, lift, H, 0, 0, dip ? 0.08 : 0.11)
  if (pk.style === 'jlead') jLeads(p, H * 0.55, { t: 0.22, reach: 0.55 })
  else leads(p, dip ? { y: H * 0.48, t: 0.25, width: w => Math.min(w * 0.72, 1.3) } : { y: lift + (H - lift) * 0.5 })
  if (pk.style === 'bridge') return bridgeMarks(p, H)
  const s = Math.min(L, D)
  if (s >= 1.1) mark(p, H, { l: L * (s < 2 ? 0.8 : 0.72), w: D * (s < 2 ? 0.8 : 0.72) })
  if (s >= 1.4 && p.pins.length > 3) dot(p, H, L - H * 0.22, D - H * 0.22)
}

/** SOT-89: flache Anschlüsse in Höhe der Platine, Kühlfahne gegenüber */
function sot89(p: Part) {
  const { L, D, H } = p
  p.k.mold(P.epoxy, L, D, 0.02, H, 0, 0, 0.1, 0.4); leads(p, { form: 'flat', y: 0.2, t: 0.36, width: w => Math.min(leadWidth(w), w > 1.2 ? w * 0.8 : 0.5) }); mark(p, H)
}

const sign = (num: string) => /^\+$/.test(num) ? '+' : /^-$/.test(num) ? '−' : /^(?:~|AC)/i.test(num) ? '~' : ''
/** Zeichen „+ − ~ ~" eines Brückengleichrichters an den Ecken, wo sie in der Pad-Bezeichnung stehen */
function bridgeMarks(p: Part, y: number, l = p.L, w = p.D, on: Paint = P.epoxy, z = 0) {
  const s = Math.min(l, w) * 0.24
  for (const q of p.pins) { const t = sign(q.num); if (t) p.k.text({ lines: [t], l: s, w: s, x: clamp(q.x, -l * 0.36, l * 0.36), y, z: clamp(q.z, -w * 0.36, w * 0.36), on, bold: true }) }
  mark(p, y, { l: l * 0.6, w: w * 0.3, z: z * (p.flip ? -1 : 1), on })
}

/** Übertrager: Wickelkörper mit Beinen, Ferritkern, Wicklung mit Klebeband */
function smdTransformer(p: Part) {
  const { L, D, H } = p
  if (p.pins.length >= 12 || H < 3 || Math.min(L, D) < 5) {
    // Netzwerk-Übertrager: vergossener Block
    p.k.mold(P.epoxy, L, D, 0.15, H, 0, 0, 0.05); leads(p, { y: H * 0.3 }); mark(p, H); dot(p, H); return
  }
  const e = edges(p.pins), v = facing(p, e.x1 - e.x0 >= e.z1 - e.z0 ? 0 : 270)
  coil(v, 0.2, H); leads(p, { y: 0.8, t: 0.3 })
}
/** E-Kern-Übertrager: Anschlussleisten vorn und hinten, Kern quer darüber, dazwischen die Wicklung (y0…H) */
export function coil(v: View, y0: number, H: number) {
  const { k, L, D } = v, b = Math.min(2.4, H * 0.2), w = D * 0.66
  k.box(P.black, L, b, D * 0.99, 0, y0, 0, 0.1)
  for (const s of [-1, 1]) k.box(P.black, L * 0.98, H * 0.62, D * 0.05, 0, y0, s * D * 0.37, 0.05)
  k.box(paint(0xd8b21e, 'gloss'), L * 0.7, H - y0 - b - H * 0.18, w, 0, y0 + b * 0.9, 0, Math.min(1, L * 0.06))
  // Kern: zwei Außenschenkel und Joch
  for (const s of [-1, 1]) k.box(P.core, L * 0.13, H - y0 - b * 0.5, D * 0.6, s * (L / 2 - L * 0.065), y0 + b * 0.5, 0, 0.08)
  k.box(P.core, L, H * 0.17, D * 0.6, 0, H * 0.83, 0, 0.08)
}

// ---------- ohne Beine ----------

export function qfn(p: Part): void {
  const { L, D, H, k, pk } = p, s = Math.min(L, D)
  if (pk.style === 'metal') {
    // DirectFET: Blechhaube, die auf den Drain-Flächen steht; darunter der Chip
    const v = facing(p, L >= D ? 270 : 0), b = Math.min(0.2, H * 0.3)
    v.k.slab(P.steel, corner(v.L, v.D, Math.min(0.7, s * 0.16)), b, H, { top: 0.08 }); v.k.box(P.silicon, v.L * 0.7, b, v.D * 0.9, 0, 0.005)
    for (const g of [-1, 1]) v.k.box(P.steel, v.L * 0.1, b + 0.02, v.D * 0.9, g * v.L * 0.45, 0, 0, 0.02)
    mark(p, H, { on: P.steel, l: L * 0.6, w: D * 0.6 }); return
  }
  if (pk.style === 'power') {
    // Kontakte sind flache Bleche, die knapp unter dem Körper hervorstehen
    const flat = H > 1.8 ? 0.5 : 0.25
    k.mold(P.epoxy, L, D, 0.02, H, 0, 0, 0.12, 0.3)
    // Beine je Pad einzeln: mehrere Pads mit gleicher Nummer sind trotzdem getrennte Beine
    leads({ ...p, pins: rawPads(p).filter(q => q.l * q.w < L * D * 0.5) }, { form: 'flat', y: flat, t: flat, width: w => w > 1.5 ? w * 0.94 : w * 0.78 })
    for (const q of [...p.pins, ...p.ep]) if (q.l * q.w > L * D * 0.2) k.box(P.tin, Math.min(q.l, L * 0.96), 0.05, Math.min(q.w, D * 0.96), clamp(q.x, -L * 0.1, L * 0.1), 0, clamp(q.z, -D * 0.1, D * 0.1), 0.01)
    mark(p, H, { l: L * 0.74, w: D * 0.7 }); dot(p, H, L - 0.25, D - 0.25); return
  }
  const lga = pk.style === 'lga', shield = lga && L * D > 60, sensor = lga && /BME|BMP|SHT|HDC|CCS|SGP|LPS|MS56|MPL/.test(p.name)
  if (shield) {
    // Funkmodul als LGA: Träger mit Abschirmhaube
    k.box(P.pcbBlack, L, 0.35, D, 0, 0, 0, 0.02); k.slab(P.steel, corner(L - 0.5, D - 0.5, 0.3, true), 0.33, H, { top: 0.1 }); mark(p, H, { on: P.steel }); dot(p, H, L - 1, D - 1, P.steel); return
  }
  if (lga) k.box(paint(0x2c4a35), L, 0.22, D, 0, 0.01, 0, 0.01)
  if (sensor) k.slab(P.steel, corner(L - 0.08, D - 0.08, 0.15, true), 0.22, H, { top: 0.06 })
  else k.box(P.epoxy, L - (lga ? 0.02 : 0), H - (lga ? 0.21 : 0.02), D - (lga ? 0.02 : 0), 0, lga ? 0.21 : 0.02, 0, 0.025)
  // Kontakte schließen bündig mit der Seitenwand ab
  if (!lga) for (const q of p.pins) {
    const a = sideOf(q, L, D); if (a.out < a.edge - 0.3) continue
    k.at(a.x(a.edge), 0, a.z(a.edge), a.deg).box(P.tin, 0.3, 0.2, Math.max(0.12, a.width * 0.84), -0.14, 0, 0, 0.01)
  }
  const on = sensor ? P.steel : P.epoxy
  if (s >= 1.2) mark(p, H, { on, l: L * 0.76, w: D * 0.7 })
  if (sensor) k.cyl(P.hole, Math.min(0.2, s * 0.08), 0.004, L * 0.28, H, D * 0.28)
  if (s >= 1.4) dot(p, H, L, D, on)
}

export function bga(p: Part): void {
  const { L, D, H, k } = p, pitch = p.pk.pitch ?? nearest(p.pins), chip = H <= 0.7, ball = Math.min(H * 0.32, pitch * 0.42)
  // Lotkugeln: nur die äußere Reihe ist zu sehen
  const e = edges(p.pins)
  for (const q of p.pins) if (Math.min(q.x - e.x0, e.x1 - q.x, q.z - e.z0, e.z1 - q.z) < pitch * 0.9) k.cyl(P.solder, Math.min(q.l * 0.55, pitch * 0.3), ball, q.x, 0, q.z, 0, 8)
  if (chip) k.box(P.silicon, L, H - ball * 0.9, D, 0, ball * 0.9, 0, 0.01)
  else {
    const t = Math.min(0.6, (H - ball) * 0.36), m = clamp(Math.min(L, D) * 0.05, 0.15, 1.2)
    k.box(paint(0x1f3d2a), L, t, D, 0, ball * 0.92, 0, 0.015); k.mold(P.epoxy, L - 2 * m, D - 2 * m, ball * 0.92 + t - 0.01, H, 0, 0, 0.3, 0.02)
  }
  const on = chip ? P.silicon : P.epoxy
  if (Math.min(L, D) >= 1) mark(p, H, { on, l: L * 0.7, w: D * 0.62 })
  dot(p, H, L * (chip ? 1 : 0.88), D * (chip ? 1 : 0.88), on)
}
const nearest = (v: Pin[]) => { let m = Infinity; for (let i = 1; i < Math.min(v.length, 60); i++) m = Math.min(m, Math.hypot(v[i].x - v[i - 1].x, v[i].z - v[i - 1].z)); return Number.isFinite(m) && m > 0.1 ? m : 0.8 }

// ---------- Leistung mit Kühlfahne ----------

/** DPAK, D2PAK, D3PAK: Fahne vorn (+z), Beine hinten. Mittlere Beine, die auf der Fahne liegen, sind gekürzt. */
export function dpak(p: Part): void {
  const all = [...p.pins, ...p.ep], big = all.reduce((a, b) => a.l * a.w >= b.l * b.w ? a : b), rest = p.pins.filter(q => q !== big)
  const dx = big.x - mean(rest.map(q => q.x)), dz = big.z - mean(rest.map(q => q.z))
  const v = facing(p, Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 0 : 180) : dz > 0 ? 270 : 90), { k, L, D, H } = v, small = v.pins.filter(q => q.l * q.w < big.l * big.w * 0.5)
  // Kunststoff nach JEDEC: 92 % der Breite lang (TO-252: 6,1 von 6,6 mm), dahinter schaut die Fahne heraus
  const tab = L > 14 ? 1.6 : L > 8.3 ? 1.35 : 1.05, len = Math.min(D - tab, L * (L > 14 ? 0.87 : 0.9)), z1 = D / 2 - tab, z0 = z1 - len, wide = L > 8.3 ? L * 0.98 : L * 0.82, tt = L > 8.3 ? 1.27 : 0.51
  k.slab(P.tin, [{ x: -wide / 2, y: z0 + 1 }, { x: wide / 2, y: z0 + 1 }, { x: wide / 2, y: D / 2 - tab * 0.45 }, { x: wide / 2 - tab * 0.45, y: D / 2 }, { x: -wide / 2 + tab * 0.45, y: D / 2 }, { x: -wide / 2, y: D / 2 - tab * 0.45 }], 0, tt, { top: 0.03 })
  k.mold(P.epoxy, L, len, 0.03, H, 0, (z0 + z1) / 2, 0.09, 0.4)
  const y = H * 0.42, t = L > 8.3 ? 0.5 : 0.45, w = (pw: number) => Math.min(leadWidth(pw), small.length > 3 ? 0.75 : L > 8.3 ? 0.95 : 0.85)
  for (const q of small) {
    const out = -(q.z - q.w / 2) - 0.35, reach = out + z0 // Weg vom Körper nach hinten
    if (reach < 0.3) continue
    const foot = clamp(reach * 0.45, 0.4, 2.3)
    k.at(q.x, 0, z0, 90).sheet(P.tin, [[-0.2, y], [Math.max(0.15, reach - foot - y * 0.55), y], [reach - foot, t / 2], [reach, t / 2]], t, w(q.l))
  }
  // gekürztes mittleres Bein
  const xs = small.map(q => q.x).sort((a, b) => a - b), step = Math.min(...xs.slice(1).map((x, i) => x - xs[i]))
  if (xs.length === 2 && step > 3.5 || xs.length >= 4 && xs.length % 2 === 0) k.box(P.tin, w(small[0].l), t, 0.9, 0, y - t / 2, z0 - 0.35, 0.03)
  mark(p, H, { view: v, l: L * 0.76, w: len * 0.62, z: (z0 + z1) / 2 })
}

/** Vorderseite eines stehenden Gehäuses mit Kühlfläche (die Fläche liegt hinten). Zuerst zählt die eingezeichnete Trennlinie
 *  zwischen Kühlblech und Kunststoff, dann der Überstand über die Beine, sonst liegt das Blech wie in der KiCad-Bibliothek oben im Bild. */
function powerFront(p: Part): number {
  const e = edges(p.pins), row = e.x1 - e.x0 >= e.z1 - e.z0, c = row ? mean(p.pins.map(q => q.z)) : mean(p.pins.map(q => q.x)), [len, dep, o] = row ? [p.L, p.D, p.pk.cy] : [p.D, p.L, p.pk.cx]
  let side = 0
  for (const g of p.f.localGraphics) {
    const s = g.shape; if (s.t !== 'line' || !/Fab|SilkS|Mech/.test(g.layer)) continue
    const [a0, a1, b0, b1] = row ? [s.a.x, s.b.x, s.a.y, s.b.y] : [s.a.y, s.b.y, s.a.x, s.b.x], d = (b0 + b1) / 2 - o
    if (Math.abs(b1 - b0) > 0.05 || Math.abs(a1 - a0) < len * 0.7 || dep / 2 - Math.abs(d) < 0.25 || Math.abs(d) < dep * 0.05) continue
    side = Math.sign(d); break
  }
  if (!side) side = Math.abs(c) > 0.45 ? -Math.sign(c) : p.flip && row ? 1 : -1
  return row ? (side < 0 ? 270 : 90) : side < 0 ? 0 : 180
}

interface PowerCase { w: number; h: number; y0: number; t: number; hole?: [number, number]; plate: number; top: number; lead: number }
/** Stehende und liegende Gehäuse mit Kühlfläche: TO-220, TO-247, TO-264, TO-126, TO-251. */
export function power(p: Part): void {
  const { pk, H } = p, st = pk.style ?? 'to220', i2 = /262|I2PAK/.test(p.name)
  if (pk.flat) return powerFlat(p, st, i2)
  const v = facing(p, powerFront(p)), { k, L, D } = v
  // Plastik: Breite, Höhe, Unterkante; Fahne darüber
  const c: PowerCase = st === 'to247' ? { w: Math.min(L, 16.3), h: 20.9, y0: H - 20.9, t: 5, hole: [3.6, 6.1], plate: 13.5, top: 0, lead: 1.2 }
    : st === 'to264' ? { w: L, h: 26, y0: H - 26, t: 5, hole: [3.3, 5.5], plate: 17, top: 0, lead: 1.2 }
      : st === 'to126' ? { w: L, h: 11, y0: H - 11, t: 2.8, hole: [3.2, 3.8], plate: 6, top: 0, lead: 0.8 }
        : st === 'to251' ? { w: L, h: 6.1, y0: H - 7.2, t: 2.3, plate: L * 0.82, top: 1.1, lead: 0.75 }
          : { w: Math.min(L, 10.4), h: 9.2, y0: H - (i2 ? 10.6 : 15.6), t: 4.5, hole: i2 ? undefined : [3.6, 2.8], plate: Math.min(L, 10), top: i2 ? 1.4 : 6.4, lead: 0.8 }
  c.y0 = Math.max(c.y0, 0.6); if (c.y0 + c.h + c.top > H) c.h = H - c.y0 - c.top
  const back = -D / 2, front = D / 2, wide = L > 13 && st === 'to220' ? L : c.w, full = st === 'full' || st === 'to247' || st === 'to264' || st === 'to126'
  const plateT = st === 'to251' ? 0.5 : st === 'to126' ? 0.6 : 1.3
  if (full) {
    // Schraubloch geht durch den Kunststoff
    const holeY = H - (st === 'full' ? 3.2 : c.hole![1]), r = (st === 'full' ? 3.2 : c.hole![0]) / 2, h0 = st === 'full' ? H - 15.8 : c.y0, y0 = Math.max(0.6, h0)
    const notch = st === 'to247' || st === 'to264' ? 1.1 : 0, X = c.w / 2
    const out: Vec2[] = notch ? [{ x: -X, y: y0 }, { x: X, y: y0 }, { x: X, y: holeY - 2.2 }, ...arc(notch, 270, 90, 5, X + 0.1, holeY - 1.1).map(q => ({ x: Math.min(q.x, X), y: q.y })), { x: X, y: H }, { x: -X, y: H }, ...arc(notch, 90, -90, 5, -X - 0.1, holeY - 1.1).map(q => ({ x: Math.max(q.x, -X), y: q.y })), { x: -X, y: holeY - 2.2 }] : corner(c.w, H - y0, 0.25, false, 0, (H + y0) / 2)
    k.front(P.epoxy, out, back + (st === 'full' ? 0 : 0.25), front - (st === 'full' ? 1.4 : 0), { holes: [circle(r, 22, 0, holeY)], top: 0.2, smooth: 40 })
    if (st === 'full') k.box(P.epoxy, c.w, 9.2, D, 0, y0, 0, 0.15)
    else k.front(P.tin, corner(c.plate, (H - y0) * 0.78, 0.6, false, 0, y0 + (H - y0) * 0.52), back, back + 0.3, { holes: [circle(r + 0.1, 22, 0, holeY)] })
    if (notch) k.at(0, holeY, front).lie('z').ring(P.epoxy, r + 1.4, 0.12, 0, -0.03, 0, 30, 6)
    k.textFront({ lines: marking(p.f.value, c.w * 0.8, c.h * 0.3), l: c.w * 0.8, w: Math.min(6, c.h * 0.34), y: y0 + c.h * (st === 'full' ? 0.32 : 0.36), z: front, on: P.epoxy, max: 2.2 })
  } else {
    const holes = c.hole ? [circle(c.hole[0] / 2, 22, 0, H - c.hole[1])] : []
    k.front(P.tin, corner(wide > 13 ? L : c.plate, H - c.y0, c.top > 2 ? 0.5 : 0.8, false, 0, (H + c.y0) / 2), back, back + plateT, { holes })
    k.at(0, c.y0, (back + plateT * 0.4 + front) / 2).box(P.epoxy, wide > 13 ? L * 0.98 : c.w, c.h, front - back - plateT * 0.4, 0, 0, 0, 0.28)
    k.textFront({ lines: marking(p.f.value, c.w * 0.82, c.h * 0.62), l: c.w * 0.82, w: c.h * 0.62, y: c.y0 + c.h * 0.52, z: front, on: P.epoxy, max: 2.2 })
  }
  // Beine: breiter Ansatz am Körper, schmal durch die Platine; versetzte Reihen werden gebogen
  const zl = clamp(mean(v.pins.map(q => q.z)), back + plateT + 0.3, front - 0.4), n = v.pins.length
  for (const q of v.pins) {
    if (!q.hole) continue
    const w = Math.min(c.lead, q.hole.l * 0.9), bend = Math.abs(q.hole.z - zl) > 0.35
    if (bend) k.wire(P.tin, [[q.x, c.y0 + 0.2, zl], [q.x, Math.max(0.8, c.y0 - 1), zl], [q.hole.x, Math.min(0.8, c.y0 * 0.3), q.hole.z], [q.hole.x, -p.T - 1.2, q.hole.z]] as V3[], w * 0.45, 0.6)
    else {
      if (n <= 3 && c.y0 > 2) k.box(P.tin, Math.min(w * 1.6, 1.8), Math.min(c.y0 * 0.55, 3.8), 0.5, q.x, c.y0 - Math.min(c.y0 * 0.55, 3.8) + 0.1, q.hole.z, 0.03)
      k.box(P.tin, w, c.y0 + p.T + 1.4, 0.5, q.hole.x, -p.T - 1.3, q.hole.z, 0.03)
    }
    joint(v, q, p.T, w / 2)
  }
}
/** Ankerpunkt für angeschraubte Kühlkörper: Ebene der Kühlfläche liegt bei z = −2,55 im gedrehten System um x, z (Bauteilkoordinaten) */
export function sinkAnchor(p: Part): { x: number; z: number; rotY: number } | undefined {
  if (p.pk.flat || !p.pins.length) return undefined
  const v = facing(p, powerFront(p)), a = v.turn * Math.PI / 180, z = -v.D / 2 + 2.55
  return { x: p.pk.cx + z * Math.sin(a), z: p.pk.cy + z * Math.cos(a), rotY: a }
}

/** liegend: Beine hinten, Fahne vorn; TabDown = Metall zur Platine */
function powerFlat(p: Part, st: string, i2: boolean) {
  const cx = mean(p.pins.filter(q => q.hole).map(q => q.x)), cz = mean(p.pins.filter(q => q.hole).map(q => q.z))
  const v = facing(p, Math.abs(cx) > Math.abs(cz) ? (cx > 0 ? 180 : 0) : cz > 0 ? 90 : 270), { k, L, D, H } = v, up = /TABUP/.test(p.name)
  const dim = st === 'to247' ? [20.9, 0, 6.1, 3.6] : st === 'to264' ? [26, 0, 5.5, 3.3] : st === 'to126' ? [11, 0, 3.8, 3.2] : st === 'to251' ? [6.1, 1.1, 0, 0] : i2 ? [9.2, 1.4, 0, 0] : [9.2, 6.4, 2.8, 3.6]
  const [len, tab, hz, hd] = dim, z1 = D / 2, z0 = Math.max(-D / 2 + 0.5, z1 - len - tab), t = st === 'to251' ? 0.5 : st === 'to126' ? 0.6 : 1.3, yt = up ? H - t : 0, full = tab === 0, w = Math.min(L, st === 'to264' ? 20.3 : st === 'to247' ? 16.3 : L)
  const holes = hd ? [circle(hd / 2, 22, 0, z1 - hz)] : []
  if (full) { k.slab(P.epoxy, corner(w, z1 - z0, 0.4, false, 0, (z0 + z1) / 2), up ? 0 : 0.25, up ? H - 0.25 : H, { holes, top: 0.2 }); k.slab(P.tin, corner(w * 0.84, (z1 - z0) * 0.78, 0.6, false, 0, z0 + (z1 - z0) * 0.52), up ? H - 0.3 : 0, up ? H : 0.3, { holes: holes.length ? [circle(hd / 2 + 0.1, 22, 0, z1 - hz)] : [] }) }
  else { k.slab(P.tin, corner(st === 'to251' ? w * 0.82 : Math.min(w, 10.2), z1 - z0, 0.5, false, 0, (z0 + z1) / 2), yt, yt + t, { holes }); k.box(P.epoxy, w, H - t * 0.4, len, 0, up ? 0 : t * 0.4, z0 + len / 2, 0.25) }
  mark(p, H, { view: v, l: w * 0.8, w: len * (full ? 0.4 : 0.66), z: z0 + len * (full ? 0.4 : 0.5), on: full || !up ? P.epoxy : P.tin })
  const yl = up ? H * 0.42 : H * 0.58, zp = v.pins.filter(q => q.hole)
  for (const q of zp) { const r = Math.min(0.4, q.hole!.l * 0.4); k.wire(P.tin, [[q.hole!.x, yl, z0 + 0.4], [q.hole!.x, yl, q.hole!.z], [q.hole!.x, -p.T - 1.2, q.hole!.z]] as V3[], r, 0.8); joint(v, q, p.T, r) }
}

const span1 = (p: Part, k: 'x' | 'z') => { const v = p.pins.map(q => (q.hole ?? q)[k]); return Math.max(...v) - Math.min(...v) }
/** TO-92: halbrunder Körper. Die flache Seite liegt näher an der Anschlussreihe. */
export function to92(p: Part): void {
  const { pk, H } = p, row = p.pins.length < 2 || span1(p, 'x') >= span1(p, 'z'), cx = mean(p.pins.map(q => q.x)), cz = mean(p.pins.map(q => q.z))
  if (pk.flat) {
    // liegend: Beine hinten, Körper vorn auf der Platine
    const v = facing(p, row ? (cz > 0 ? 90 : 270) : cx > 0 ? 180 : 0), { k, L, D } = v, r = Math.min(L / 2, 2.6), len = 4.6, z1 = D / 2, down = !/FLATSIDEUP|HORIZONTAL1/.test(p.name), d = Math.min(H - 0.1, 3.8)
    const shape = dee(r, d).map(q => ({ x: q.x, y: down ? q.y : d - q.y })) // Schnitt x–y, flache Seite unten bzw. oben
    k.front(P.epoxy, shape.map(q => ({ x: q.x, y: q.y + (H - d) })), z1 - len, z1, { top: 0.15, bottom: 0.15, smooth: 40 })
    if (!down) mark(p, H, { view: v, l: r * 1.6, w: len * 0.7, z: z1 - len / 2 })
    const yl = down ? H - d + 1.4 : H - 1.4
    v.pins.forEach(q => { const x0 = clamp(q.x, -1.3, 1.3); k.wire(P.tin, [[x0, yl, z1 - len + 0.2], [x0, yl, z1 - len - 0.5], [q.hole?.x ?? q.x, yl, q.hole?.z ?? q.z], [q.hole?.x ?? q.x, -p.T - 1.1, q.hole?.z ?? q.z]] as V3[], 0.24, 0.5, 8); if (q.hole) joint(v, q, p.T, 0.24) }); return
  }
  // flache Seite nach vorn (+z)
  const v = facing(p, row ? (cz > 0.05 ? 270 : cz < -0.05 ? 90 : 270) : cx > 0.05 ? 0 : cx < -0.05 ? 180 : 0), { k, L, D } = v, len = H > 9 ? 7.8 : H < 5.5 ? Math.min(3.2, H * 0.65) : 4.6, y0 = Math.max(0.5, H - len)
  if (H < 5.5) { k.front(P.epoxy, [{ x: -L / 2, y: y0 }, { x: L / 2, y: y0 }, { x: L / 2, y: H - 0.2 }, { x: L / 2 - 0.3, y: H }, { x: -L / 2 + 0.3, y: H }, { x: -L / 2, y: H - 0.2 }], -D / 2, D / 2, { top: 0.15, bottom: 0.2 }) }
  else k.slab(P.epoxy, dee(L / 2, D).map(q => ({ x: q.x, y: D / 2 - q.y })), y0, H, { top: 0.18, smooth: 40 })
  k.textFront({ lines: marking(p.f.value, L * 0.74, len * 0.6), l: L * 0.74, w: len * 0.6, y: y0 + len * 0.52, z: D / 2, on: P.epoxy, max: 1.3 })
  // Beine kommen im 1,27-mm-Raster aus dem Körper und spreizen sich zu den Bohrungen
  const s = [...v.pins].sort((a, b) => a.x - b.x || a.z - b.z), n = s.length, zl = D / 2 - Math.min(1.4, D * 0.36)
  s.forEach((q, i) => {
    if (!q.hole) return
    const x = n > 1 ? (i - (n - 1) / 2) * (n === 2 ? 2.54 : 1.27) * Math.min(1, L / 4.6) : 0, near = Math.hypot(q.hole.x - x, q.hole.z - zl) < 0.35
    k.wire(P.tin, (near ? [[q.hole.x, y0 + 0.2, q.hole.z], [q.hole.x, -p.T - 1.1, q.hole.z]] : [[x, y0 + 0.2, zl], [x, Math.max(y0 * 0.7, 0.6), zl], [q.hole.x, Math.min(0.7, y0 * 0.25), q.hole.z], [q.hole.x, -p.T - 1.1, q.hole.z]]) as V3[], 0.23, 0.3, 8)
    joint(v, q, p.T, 0.23)
  })
}
/** D-förmiger Schnitt: halbe Breite r, Tiefe d; flache Seite bei y = 0, Rundung bei y = d */
function dee(r: number, d: number): Vec2[] {
  const m = Math.max(0, d - r), a = Math.asin(clamp(m / r, 0, 0.95)) * 180 / Math.PI
  return arc(r, -a, 180 + a, 16, 0, m).map(q => ({ x: q.x, y: Math.max(0, q.y) }))
}

// ---------- bedrahtete Bausteine ----------

/** Beinchen eines DIP: breiter Ansatz neben dem Körper, schmale Spitze durch die Platine */
function dipLegs(v: View, T: number, y: number) {
  const inX = !rowsAlongX(v), body = (inX ? v.L : v.D) / 2
  for (const q of v.pins) {
    const h = q.hole; if (!h) continue
    const s = Math.sign(inX ? h.x : h.z) || 1, out = Math.abs(inX ? h.x : h.z) - body, w = 1.3, t = 0.25, c = v.k.at(inX ? s * body : h.x, 0, inX ? h.z : s * body, inX ? (s > 0 ? 0 : 180) : s > 0 ? -90 : 90)
    c.sheet(P.tin, [[-0.3, y], [out, y], [out, 0.75]], t, w)
    c.box(P.tin, t, 0.9 + T + 1.1, 0.46, out, -T - 1.1, 0, 0.03)
    joint(v, q, T, 0.23)
  }
}
export function dip(p: Part): void {
  const { L, D, H, k } = p, y0 = Math.min(0.55, H * 0.14), ym = y0 + (H - y0) * 0.46, one = p.pins.find(isPin1), inX = !rowsAlongX(p)
  // Kerbe an der Stirnseite von Anschluss 1
  const v = facing(p, inX ? ((one?.z ?? -1) > 0 ? 270 : 90) : (one?.x ?? -1) > 0 ? 0 : 180), r = Math.min(0.8, v.L * 0.13), X = v.L / 2, Z = v.D / 2, d = 0.22
  k.mold(P.epoxy, L, D, y0, ym + 0.02, 0, 0, 0.09, 0.98)
  const top = (e: number): Vec2[] => [{ x: -X + e, y: -Z + e }, { x: X - e, y: -Z + e }, { x: X - e, y: Z - e }, ...arc(r, 0, -180, 10, 0, Z - e), { x: -X + e, y: Z - e }]
  v.k.slab(P.epoxy, top(0.02), ym, H, { top: d, smooth: 25 })
  dipLegs(p, p.T, ym)
  mark(p, H, { l: inX ? L * 0.7 : L * 0.76, w: inX ? D * 0.76 : D * 0.7 }); dot(p, H, L - 0.5, D - 0.5)
}

/** einreihiges Gehäuse, stehend */
export function sip(p: Part): void {
  const { pk, H, name } = p, e = edges(p.pins), row = e.x1 - e.x0 >= e.z1 - e.z0, v0 = facing(p, row ? 270 : 0), one = v0.pins.find(isPin1), { k, L, D } = v0
  const y0 = Math.min(0.6, H * 0.08), net = /NETZWERK/i.test(pk.label) || /ARRAY|R_NET|RN\d/.test(name), body = net ? paint(0x20242c) : P.epoxy, c = Math.min(1, L * 0.06, H * 0.2), left = (one?.x ?? -1) < 0
  const lead = v0.pins.filter(q => q.hole)
  k.front(body, corner(L, H - y0, left ? [0, 0, 0, c] : [0, 0, c, 0], false, 0, (H + y0) / 2), -D / 2, D / 2, { top: Math.min(0.12, D * 0.1), bottom: Math.min(0.12, D * 0.1) })
  if (H > 18 && L > 25) for (const s of [-1, 1]) k.at(s * (L / 2 - 2.6), H * 0.78, D / 2).lie('z').cyl(P.hole, 1.7, 0.01)
  k.textFront({ lines: marking(p.f.value, L * 0.76, (H - y0) * 0.6), l: L * 0.76, w: (H - y0) * 0.6, x: L * 0.03, y: (H + y0) / 2, z: D / 2, on: body })
  if (D >= 1.6) mark(p, H, { l: row ? L * 0.8 : D * 0.7, w: row ? D * 0.7 : L * 0.8, on: body, maxLines: 1 })
  if (one) k.at(one.x, y0 + Math.min(1, H * 0.16), D / 2).lie('z').cyl(P.print, Math.min(0.4, H * 0.05), 0.008)
  for (const q of lead) leg(v0, q, p.T, y0 + 0.3, { shape: 'flat', fill: 0.62 })
}

/** Metallgehäuse: Boden mit Rand, Becher, Nase an Anschluss 1; TO-3 als Raute mit Schraublöchern */
export function can(p: Part): void {
  const { L, D, H, k, pk, name } = p
  if (/LDR|Fotowider/i.test(pk.label + name)) return photoResistor(p)
  if (/TO-3$/.test(pk.label)) {
    const v = facing(p, L >= D ? 270 : 0), X = v.L / 2, r = Math.min(v.D / 2, 12.7), t = 1.6
    const hx = v.pegs.length ? v.pegs.map(q => q.x) : v.pins.filter(q => q.hole && q.hole.l > 2.5).map(q => q.x)
    v.k.slab(P.steel, [...arc(r * 0.99, 42, 138, 10), ...arc(4.6, 118, 242, 8, -X + 4.6), ...arc(r * 0.99, 222, 318, 10), ...arc(4.6, -62, 62, 8, X - 4.6)], 0, t, { top: 0.15, holes: (hx.length ? hx : [-15.1, 15.1]).map(x => circle(2, 18, x, 0)) })
    v.k.turn(P.steel, [[0, t], [10.4, t], [10.2, H - 1], [9.4, H - 0.2], [8.4, H], [0, H]], 0, 0, 0, 44); legs(p, p.T, 0.1, { only: q => !!q.hole && q.hole.l < 2.5 }); mark(p, H, { l: 12, w: 8, on: P.steel }); return
  }
  const r = Math.min(L, D) / 2, lens = /LENS/.test(name), win = /WINDOW/.test(name), y0 = Math.min(3, H * 0.25), rb = r * 0.86, one = p.pins.find(isPin1) ?? p.pins[0], a = one ? Math.atan2(one.z, one.x) : 2.4
  k.turn(P.steel, [[0, y0], [r, y0], [r, y0 + 0.4], [rb, y0 + 0.75], [rb, H - (lens ? r * 0.7 : 0.35)], [rb - 0.35, H - (lens ? r * 0.7 - 0.2 : 0)], [0, H - (lens ? r * 0.7 - 0.2 : 0)]], 0, 0, 0, 40)
  k.at(Math.cos(a) * r, y0, Math.sin(a) * r, -a * 180 / Math.PI).box(P.steel, 0.8, 0.35, 0.8, 0.1)
  if (win) k.cyl(paint(0x32404a, 'gloss'), rb * 0.6, 0.02, 0, H - 0.015)
  if (lens) { const R = rb * 0.8, n = 8; k.turn(paint(0xdfe9ee, 'lens'), Array.from({ length: n + 1 }, (_, i): [number, number] => [R * Math.cos(i / n * Math.PI / 2), H - r * 0.5 + r * 0.5 * Math.sin(i / n * Math.PI / 2)])) }
  if (!win && !lens) mark(p, H, { l: rb * 1.3, w: rb * 0.9, on: P.steel })
  for (const q of p.pins) if (q.hole) { const s = Math.min(1, rb * 0.6 / Math.max(0.1, Math.hypot(q.hole.x, q.hole.z))); k.wire(P.gold, [[q.hole.x * s, y0 + 0.1, q.hole.z * s], [q.hole.x * s, y0 * 0.7, q.hole.z * s], [q.hole.x, y0 * 0.2, q.hole.z], [q.hole.x, -p.T - 1.1, q.hole.z]] as V3[], 0.23, 0.3, 8); joint(p, q, p.T, 0.23) }
}
/** Fotowiderstand: runde Keramikscheibe mit Mäander */
function photoResistor(p: Part) {
  const v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D, H } = v, flat = Math.min(L, D) < 1.6
  const c = flat ? k.at(0, H / 2, -D / 2).lie('z') : k.at(0, H - Math.min(2, H * 0.45), 0), w = flat ? H : D, t = flat ? D : Math.min(2, H * 0.45)
  c.slab(P.ceramic, corner(L, w, Math.min(L, w) * 0.42, true), 0, t, { top: Math.min(0.15, t * 0.3) })
  const n = 5; for (let i = 0; i < n; i++) c.box(paint(0xb0452a, 'gloss'), L * 0.62, 0.012, w * 0.05, (i % 2 ? 1 : -1) * L * 0.05, t - 0.004, (i - (n - 1) / 2) * w * 0.13)
  legs(v, p.T, H * 0.5, { fill: 0.6 })
}

/** Brückengleichrichter zum Durchstecken: stehend in einer Reihe, rund, quadratisch mit Schraubloch oder DIP */
export function bridge(p: Part): void {
  const { L, D, H, k } = p, e = edges(p.pins), line = Math.min(e.x1 - e.x0, e.z1 - e.z0) < 3.5
  if (line) {
    const v = facing(p, e.x1 - e.x0 >= e.z1 - e.z0 ? 270 : 0), y0 = Math.min(4, H * 0.2), plus = v.pins.find(q => q.num === '+') ?? v.pins[0], left = plus.x < 0, c = Math.min(3, v.L * 0.14), hole = v.L > 16
    v.k.front(P.epoxy, corner(v.L, H - y0, left ? [0, 0, 0.4, c] : [0, 0, c, 0.4], false, 0, (H + y0) / 2), -v.D / 2, v.D / 2, { top: 0.25, bottom: 0.25, holes: hole ? [circle(1.7, 20, 0, H - 4.2)] : [] })
    for (const q of v.pins) { const t = sign(q.num); if (t) v.k.textFront({ lines: [t], l: 2.4, w: 2.4, x: q.x, y: y0 + 1.7, z: v.D / 2, on: P.epoxy, bold: true }); if (q.hole) leg(v, q, p.T, y0 + 0.4, { shape: 'flat', fill: 0.8 }) }
    v.k.textFront({ lines: marking(p.f.value, v.L * 0.7, H * 0.26), l: v.L * 0.7, w: H * 0.26, y: y0 + (H - y0) * (hole ? 0.42 : 0.56), z: v.D / 2, on: P.epoxy }); return
  }
  const round = /ROUND|WOB|W0\d|B\d+C\d+R/.test(p.name) && Math.abs(L - D) < 1.5, dipLike = p.pins.some(q => Math.abs(q.x) > L / 2 + 0.2 || Math.abs(q.z) > D / 2 + 0.2)
  if (dipLike) { k.mold(P.epoxy, L, D, 0.4, H, 0, 0, 0.09, 0.45); dipLegs(p, p.T, H * 0.46); bridgeMarks(p, H); return }
  if (round) k.cyl(P.epoxy, Math.min(L, D) / 2, H - 1.2, 0, 1.2, 0, 0.25, 40)
  else {
    const s = Math.min(L, D), hole = s > 14, plus = p.pins.find(q => q.num === '+') ?? p.pins[0], c: [number, number, number, number] = [0.6, 0.6, 0.6, 0.6]
    c[plus.x > 0 ? (plus.z > 0 ? 2 : 1) : plus.z > 0 ? 3 : 0] = s * 0.14
    k.slab(P.epoxy, corner(L, D, c), Math.min(0.8, H * 0.1), H, { top: 0.4, holes: hole ? [circle(Math.min(2.6, s * 0.12), 22)] : [] })
  }
  legs(p, p.T, 1.6); bridgeMarks(p, H, L * 0.92, D * 0.92, P.epoxy, !round && Math.min(L, D) > 14 ? D * 0.24 : 0)
}

/** IC-Sockel, wahlweise mit eingestecktem Baustein (Bauform „DIP im Sockel") */
export function dipSocket(p: Part): void {
  const { L, D, H, k, pk } = p, long = rowsAlongX(p) ? 'x' : 'z', v = facing(p, long === 'z' ? 270 : 0), with1 = /im Sockel/.test(pk.label), hs = with1 ? Math.min(4.8, H * 0.58) : H, plcc = /PLCC/.test(p.name + pk.label)
  // zwei Reihen? Rasten je Seite zählen (nicht runden: ±12,7 mm fiele je nach letzter Stelle in verschiedene Rasten)
  const xs = v.pins.map(q => q.x).sort((a, b) => a - b), dual = xs.reduce((n, x, i) => n + (!i || x - xs[i - 1] > 0.5 ? 1 : 0), 0) === 2
  if (plcc || !dual) {
    // Rahmen mit Kontakten an den Rändern (PLCC, PGA, Relaissockel …)
    const m = Math.min(L, D) * (plcc ? 0.14 : 0.06)
    k.slab(P.black, corner(L, D, 0.6), 0.4, hs, { top: 0.15, holes: plcc ? [corner(L - 2 * m, D - 2 * m, 0.4)] : [] }); if (plcc) k.box(P.black, L * 0.95, 0.9, D * 0.95, 0, 0.4)
    else for (const q of p.pins) k.cyl(P.hole, Math.min(0.5, nearest(p.pins) * 0.2), 0.01, clamp(q.x, -L / 2 + 0.6, L / 2 - 0.6), hs - 0.002, clamp(q.z, -D / 2 + 0.6, D / 2 - 0.6), 0, 10)
    legs(p, p.T, 0.6); return
  }
  // zwei Leisten mit Querstegen, Kerbe an der Seite von Anschluss 1
  const w = Math.min(2.54, v.L * 0.3), gap = v.L - 2 * w, r = Math.min(1.2, gap * 0.2), one = v.pins.find(isPin1), top = (one?.z ?? -1) <= 0 ? -1 : 1
  for (const s of [-1, 1]) v.k.box(P.black, w, hs - 0.5, v.D, s * (v.L - w) / 2, 0.5, 0, 0.15)
  for (const z of [-1, 0, 1]) { if (z === 0 && v.D < 14) continue; v.k.slab(P.black, z === top ? [{ x: -gap / 2 - 0.1, y: top * v.D / 2 }, ...arc(r, top > 0 ? 180 : 180, top > 0 ? 360 : 0, 8, 0, top * v.D / 2), { x: gap / 2 + 0.1, y: top * v.D / 2 }, { x: gap / 2 + 0.1, y: top * (v.D / 2 - 2.6) }, { x: -gap / 2 - 0.1, y: top * (v.D / 2 - 2.6) }] : corner(gap + 0.2, 1.6, 0, false, 0, z * (v.D / 2 - 0.8)), 0.5, hs * 0.8) }
  for (const q of v.pins) { const h = q.hole ?? q; v.k.box(P.tin, 0.9, 0.012, 0.6, h.x, hs - 0.004, h.z); v.k.box(P.hole, 0.5, 0.016, 0.28, h.x, hs - 0.004, h.z) }
  legs(v, p.T, 0.7, { d: 0.5 })
  if (with1) {
    const y0 = hs + 0.35, b = Math.min(v.L - 2.6, v.L * 0.86), notch = Math.min(0.8, b * 0.13), Z = v.D / 2 - 0.3, X = b / 2
    v.k.slab(P.epoxy, [{ x: -X, y: -Z }, ...(top < 0 ? arc(notch, 180, 0, 8, 0, -Z) : []), { x: X, y: -Z }, { x: X, y: Z }, ...(top > 0 ? arc(notch, 0, -180, 8, 0, Z) : []), { x: -X, y: Z }], y0, H, { top: 0.2, smooth: 25 })
    for (const q of v.pins) { const h = q.hole ?? q, s = Math.sign(h.x) || 1, c = v.k.at(s * X, 0, h.z, s > 0 ? 0 : 180), o = Math.max(0.15, Math.abs(h.x) - X); c.sheet(P.tin, [[-0.2, y0 + (H - y0) * 0.4], [o, y0 + (H - y0) * 0.4], [o, hs - 0.1]], 0.25, 1.3) }
    mark(p, H, { l: long === 'z' ? b * 0.74 : D * 0.7, w: long === 'z' ? D * 0.7 : b * 0.74 })
  }
}
