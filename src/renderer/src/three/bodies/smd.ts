// Kleine SMD-Bauteile: Chips, Drosseln, Dioden, Tantal, Elkos, LEDs, Quarze.
import { circle, corner, P, paint, type Paint } from './kit'
import { canBody } from './tht'
import { capText, cathode, clamp, dot, facing, henryCode, isPin1, jLeads, leads, ledColor, mark, marking, median, ohmCode, ohmRings, openSide, plusPin, sideOf, twoPole, type Part, type View } from './part'

// ---------- Chips ----------

/** Quader mit metallisierten Enden: Körper k, Kappen t lang */
function chipBody(v: View, k: Paint, t: number, r: number) {
  const { L, D, H } = v, c = Math.min(0.02, H * 0.05)
  v.k.box(k, L - t * 1.2, H - c, D - 2 * c, 0, c / 2, 0, r)
  for (const s of [-1, 1]) v.k.box(P.tin, t, H, D, s * (L - t) / 2, 0, 0, r)
}

export function chipR(p: Part): void {
  const { H } = p, st = p.pk.style, code = ohmCode(p.f.value)
  if (st === 'array') return resistorArray(p, code)
  if (st === 'power') return shunt(p, code)
  const v = twoPole(p), { L, D } = v
  if (st === 'melf') {
    // Zylinder mit Metallkappen und Farbringen; ohne lesbaren Wert bleiben die Ringe weg
    const r = Math.min(D, H) / 2, c = v.k.at(-L / 2, H / 2, 0).lie('x'), t = L * 0.16, rings = ohmRings(p.f.value)
    c.turn(P.tin, [[0, 0], [r * 0.9, 0], [r, r * 0.12], [r, t], [0, t]]); c.turn(P.tin, [[0, L - t], [r, L - t], [r, L - r * 0.12], [r * 0.9, L], [0, L]])
    c.cyl(paint(0x8db9bd), r * 0.955, L - 2 * t, 0, t, 0)
    const n = rings.length, w = (L - 2 * t) * 0.09
    rings.forEach((k, i) => c.cyl(paint(k), r * 0.963, w, 0, t + (L - 2 * t) * (0.12 + 0.72 * i / Math.max(4, n)), 0))
    return
  }
  const t = clamp(Math.min(L, D) * 0.28, 0.06, 0.6), c = 0.01
  v.k.box(P.ceramic, L - t, H - 0.03, D - 2 * c, 0, 0.005, 0, 0.01)
  v.k.box(P.film, L - 2 * t + 0.02, 0.035, D * 0.94, 0, H - 0.037, 0, 0.006)
  for (const s of [-1, 1]) v.k.box(P.tin, t, H, D, s * (L - t) / 2, 0, 0, Math.min(0.03, H * 0.1))
  if (code && Math.min(L, D) >= 0.7) v.k.text({ lines: [code], l: (L - 2 * t) * 0.9, w: D * 0.72, y: H, ink: 0xf0f0ee })
}

/** Netzwerk: Keramik mit schwarzem Lack, je Anschluss eine Metallkante */
function resistorArray(p: Part, code: string) {
  const { L, D, H, k } = p
  k.box(P.ceramic, L - 0.02, H - 0.03, D - 0.02, 0, 0, 0, 0.01)
  const quer = p.pins.filter(q => Math.abs(q.x) / L >= Math.abs(q.z) / D).length > p.pins.length / 2
  k.box(P.film, quer ? L * 0.62 : L * 0.95, 0.035, quer ? D * 0.95 : D * 0.62, 0, H - 0.037, 0, 0.006)
  for (const q of p.pins) {
    const s = sideOf(q, L, D), w = s.width * 0.82, d = Math.min(quer ? L * 0.19 : D * 0.19, 0.45), c = k.at(s.x(s.edge - d / 2), 0, s.z(s.edge - d / 2), s.deg)
    c.box(P.tin, d, H, w, 0, 0, 0, 0.015)
  }
  if (code) k.text({ lines: [code], l: quer ? D * 0.8 : L * 0.8, w: quer ? L * 0.5 : D * 0.5, y: H, turn: quer ? -90 : 0, ink: 0xf0f0ee })
}

/** Messwiderstand: Metallstreifen mit Kupferenden, bei vier Anschlüssen mit eigenen Messfingern */
function shunt(p: Part, code: string) {
  const { L, D, H, k } = p, quer = p.pins.filter(q => Math.abs(q.x) / L >= Math.abs(q.z) / D).length <= p.pins.length / 2
  const c = k.at(0, 0, 0, quer ? 90 : 0), l = quer ? D : L, w = quer ? L : D, t = clamp(l * 0.2, 0.2, 1.6)
  c.box(paint(0x8a8d90, 'brushed'), l - t, H * 0.72, w * 0.97, 0, H * 0.16, 0, 0.02)
  c.box(P.black, l - 2 * t + 0.05, H * 0.86, w * 0.985, 0, H * 0.14, 0, 0.03)
  const v = facing(p, quer ? 0 : 270)
  if (p.pins.length >= 4) for (const q of v.pins) { const e = Math.sign(q.x) || 1, z0 = Math.max(-w / 2, q.z - q.w / 2), z1 = Math.min(w / 2, q.z + q.w / 2); if (z1 - z0 > 0.1) c.box(P.tin, t, H, (z1 - z0) * 0.98, e * (l - t) / 2, 0, (z0 + z1) / 2, 0.02) }
  else for (const s of [-1, 1]) c.box(P.tin, t, H, w, s * (l - t) / 2, 0, 0, 0.03)
  p.k.text({ lines: code ? [code] : marking(p.f.value, l * 0.5, w * 0.6, 1), l: (l - 2 * t) * 0.86, w: w * 0.6, y: H, turn: quer ? -90 : 0 })
}

export function chipC(p: Part): void {
  const v = twoPole(p); chipBody(v, P.mlcc, clamp(v.L * 0.24, 0.07, 0.75), clamp(v.H * 0.07, 0.01, 0.09))
}
export function chipF(p: Part): void {
  const v = twoPole(p), { L, D, H, k } = v, t = clamp(L * 0.2, 0.08, 0.7), ptc = /PTC|MF-|POLY|PPTC|RESET|1812|2920|0ZC|NSMD|SMD\d{3}/.test(p.name)
  if (ptc) {
    // rückstellende Sicherung: Laminat mit halbrunden Kerben an den Enden
    k.box(paint(0x1e5a3c), L - 0.02, H - 0.02, D - 0.02, 0, 0.01, 0, 0.02)
    const r = Math.min(D * 0.16, t * 0.7)
    for (const s of [-1, 1]) k.slab(P.tin, [{ x: s * (L / 2 - t), y: -D / 2 }, { x: s * L / 2, y: -D / 2 }, ...Array.from({ length: 7 }, (_, i) => ({ x: s * (L / 2 - r * Math.sin(i / 6 * Math.PI)), y: -r * Math.cos(i / 6 * Math.PI) })), { x: s * L / 2, y: D / 2 }, { x: s * (L / 2 - t), y: D / 2 }], 0, H)
  } else { k.box(P.ceramic, L - t, H - 0.02, D - 0.02, 0, 0, 0, 0.02); k.box(paint(0x2f8757), L - 2 * t, 0.03, D * 0.9, 0, H - 0.03, 0, 0.005); for (const s of [-1, 1]) k.box(P.tin, t, H, D, s * (L - t) / 2, 0, 0, 0.03) }
  const amp = /(\d+(?:[.,]\d+)?)\s*(m?A)(?![A-Z0-9])/i.exec(p.f.value)
  if (amp && L >= 1.5) k.text({ lines: [`${amp[1]}${/^m/i.test(amp[2]) ? 'mA' : 'A'}`], l: (L - 2 * t) * 0.9, w: D * 0.6, y: H, ink: 0xffffff })
}

// ---------- Induktivitäten ----------

export function chipL(p: Part): void {
  const { L, D, H, k, pk } = p, small = Math.min(L, D)
  if (pk.style === 'antenna') {
    const v = facing(p, L >= D ? 270 : 0)
    v.k.box(P.white, v.L - 0.3, H, v.D, 0, 0, 0, 0.05)
    for (const s of [-1, 1]) v.k.box(P.tin, Math.min(0.5, v.L * 0.12), H * 0.99, v.D * 1.0, s * (v.L / 2 - Math.min(0.25, v.L * 0.06)), 0.002, 0, 0.03)
    // aufgedruckte Leiterschleife
    const n = Math.max(3, Math.round(v.L / 1.1)), step = (v.L - 1.6) / n
    for (let i = 0; i <= n; i++) v.k.box(P.tin, step * 0.3, 0.006, v.D * 0.8, -v.L / 2 + 0.8 + i * step, H - 0.003, 0)
    legsTHT(p); return
  }
  if (p.pk.style !== 'power' && pk.style !== 'drum') { const v = twoPole(p); chipBody(v, P.ferrite, clamp(v.L * 0.22, 0.07, 0.6), clamp(v.H * 0.07, 0.01, 0.09)); return }
  const code = henryCode(p.f.value), lines = code ? [code] : marking(p.f.value, L * 0.6, D * 0.35, 2)
  const pads = (h: number) => { for (const q of p.pins) { const s = sideOf(q, L, D), c = k.at(s.x(s.edge), 0, s.z(s.edge), s.deg), w = Math.min(s.width * 0.86, (Math.abs(s.deg) === 90 ? L : D) * 0.92); c.box(P.tin, Math.min(small * 0.16, 1.2), 0.12, w, -Math.min(small * 0.08, 0.6) + 0.01, 0, 0, 0.02); c.box(P.tin, 0.1, h, w, -0.04, 0, 0, 0.02) } }
  if (pk.style === 'drum') {
    // Spulenkern: Fußplatte, sichtbare Kupferwicklung, Deckscheibe
    const b = Math.min(0.32 * H, 1.6), r = small / 2, top = Math.max(0.5, H * 0.16)
    k.slab(P.black, corner(L, D, small * 0.24), 0.02, b, { top: 0.12 })
    const turns = Math.max(3, Math.round((H - b - top) / 0.45)), dy = (H - b - top) / turns, prof: [number, number][] = []
    for (let i = 0; i <= turns * 2; i++) prof.push([r * (i % 2 ? 0.84 : 0.79), b + i * dy / 2])
    k.turn(P.wire, prof, 0, 0, 0, 36); k.cyl(P.core, r * 0.97, top, 0, H - top, 0, 0.12, 44); pads(b * 0.8)
    k.text({ lines, l: r * 1.35, w: r * 0.7, y: H, on: P.core }); return
  }
  if (p.pins.length >= 4 && Math.max(L, D) < 5 || Math.max(L, D) < 2.8) { k.slab(P.ferrite, corner(L - 0.02, D - 0.02, small * 0.05), 0.02, H, { top: H * 0.06 }); pads(H * 0.7); return }
  // vergossene Leistungsdrossel: Ecken schräg, Oberkante gefast, Anschlussbleche an den Stirnseiten hochgezogen
  k.slab(P.darkGrey, corner(L - 0.04, D - 0.04, small * 0.09), 0.03, H, { top: Math.min(H * 0.08, 0.3), bottom: 0.05 }); pads(Math.min(H * 0.42, 1.8))
  k.cyl(paint(0x2b2d31, 'matt'), Math.min(small * 0.42, 9), 0.006, 0, H - 0.004, 0, 0, 40)
  mark(p, H + 0.002, { lines, l: L * 0.62, w: D * 0.34, on: P.darkGrey, bold: true, max: 2.6 })
}
const legsTHT = (p: Part) => leads(p, { form: 'flat', y: 0.1 })

// ---------- Dioden, Tantal ----------

export function diode(p: Part): void {
  const v = twoPole(p, cathode(p)), { L, D, H, k } = v
  if (p.pk.style === 'melf') {
    const r = Math.min(D, H) / 2, c = k.at(-L / 2, H / 2, 0).lie('x'), t = L * 0.15, big = r > 1.1
    c.turn(P.tin, [[0, 0], [r * 0.92, 0], [r, r * 0.1], [r, t], [0, t]]); c.turn(P.tin, [[0, L - t], [r, L - t], [r, L - r * 0.1], [r * 0.92, L], [0, L]])
    // kleine Bauform aus Glas, große aus schwarzem Kunststoff
    if (big) c.cyl(P.epoxy, r * 0.96, L - 2 * t, 0, t, 0); else { c.cyl(paint(0xc2571f, 'lens'), r * 0.95, L - 2 * t, 0, t, 0); c.cyl(P.tin, r * 0.45, L - 2 * t, 0, t, 0) }
    c.cyl(big ? P.print : P.black, r * 0.97, L * 0.09, 0, t + L * 0.04, 0); return
  }
  // Kontakte unter dem Körper: DFN-Bauform ohne Beine
  const under = p.pins.every(q => { const s = sideOf(q, p.L, p.D); return s.out - s.edge < 0.16 })
  const lift = under ? 0.02 : Math.min(0.08, H * 0.06), band = L * 0.13, x = -L * (L > 3 ? 0.31 : 0.29)
  k.mold(P.epoxy, L, D, lift, H, 0, 0, H > 1.6 ? 0.1 : 0.12, H > 1.6 ? 0.42 : 0.5)
  if (under) for (const q of v.pins) k.box(P.tin, Math.min(q.l, L * 0.3), 0.05, Math.min(q.w, D * 0.9), clamp(q.x, -L / 2 + 0.12, L / 2 - 0.12), 0, q.z)
  else if (H > 1.5) jLeads(v, H * 0.42, { t: clamp(H * 0.09, 0.12, 0.24), reach: 0.42 })
  else leads(v, { y: H * 0.45, t: clamp(H * 0.14, 0.08, 0.18) })
  const top = { l: L - 2 * Math.min(0.12 * H, D * 0.12), w: D - 2 * Math.min(0.12 * H, D * 0.12) - 0.1 }
  k.box(P.print, band, 0.005, top.w * 0.985, x, H - 0.0035, 0)
  if (L > 2.4) { const from = x + band / 2, to = top.l / 2, lines = marking(p.f.value, (to - from) * 0.86, D * 0.6, 2); mark(p, H, { view: v, lines, l: (to - from) * 0.86, w: D * 0.62, x: (from + to) / 2 }) }
}
export function tantal(p: Part): void {
  const v = twoPole(p, plusPin(p)), { L, D, H, k } = v, dark = /POLY|POSCAP|T5[0-9]{2}|TPS[A-Z]|OS-?CON/.test(p.name), body = dark ? P.epoxy : P.tantal
  k.mold(body, L, D, 0.08, H, 0, 0, 0.09, 0.45)
  jLeads(v, H * 0.44, { t: clamp(H * 0.08, 0.1, 0.2), reach: 0.12 })
  const w = D - 2 * Math.min(0.09 * H, D * 0.12) - 0.1
  k.box(dark ? P.print : paint(0x6a3410), L * 0.15, 0.005, w * 0.985, -L * 0.33, H - 0.0035, 0)
  const t = capText(p.f.value)
  mark(p, H, { view: v, lines: t.length ? t : marking(p.f.value, L * 0.5, D * 0.6, 2), l: L * 0.52, w: D * 0.7, x: L * 0.1, on: body, bold: true })
}

/** SMD-Elko: Bodenplatte mit zwei schrägen Ecken am Pluspol, Alubecher mit Sicke, schwarzes Feld am Minuspol */
export function elecSMD(p: Part): void {
  if (p.pk.flat) {
    // liegend: Becher nach vorn, die Anschlüsse kommen hinten heraus und liegen auf den Pads
    const v = facing(p, openSide(p)), r = Math.min(v.L, v.H) / 2, y = v.H - r, zb = -v.D / 2, plus = plusPin(p), m = v.pins.find((_, i) => p.pins[i] !== plus)
    canBody(v.k.at(0, y, zb).lie('z'), r, v.D, (m?.x ?? 1) > 0 ? 0 : Math.PI, P.alu)
    for (const q of v.pins) v.k.wire(P.tin, [[clamp(q.x, -r * 0.6, r * 0.6), y, zb + 0.1], [clamp(q.x, -r * 0.6, r * 0.6), y, zb - 0.7], [q.x, 0.3, Math.min(q.z + q.w * 0.25, zb - 1)], [q.x, 0.3, q.z - q.w * 0.35]], 0.3, 0.5, 8)
    return
  }
  const v = twoPole(p, plusPin(p)), { L, D, H, k } = v, s = Math.min(L, D), r = s * 0.475, base = clamp(H * 0.16, 0.5, 1.3)
  k.slab(P.black, corner(s, s, [s * 0.15, 0, 0, s * 0.15]), 0.02, base, { top: 0.08 })
  k.slab(P.black, corner(s * 0.96, s * 0.96, [s * 0.15, 0, 0, s * 0.15]), base - 0.01, base + 0.22)
  for (const q of v.pins) { const g = Math.sign(q.x) || 1, out = Math.abs(q.x) + q.l / 2 - 0.3, w = Math.min(q.w * 0.75, s * 0.2); k.box(P.tin, Math.max(0.3, out - s * 0.3), 0.16, w, g * (out + s * 0.3) / 2, 0, q.z, 0.02) }
  // Sicke knapp über dem Boden, gerundete Oberkante
  const e = Math.min(0.4, r * 0.16), y0 = base + 0.1, n = y0 + Math.min(1.2, (H - y0) * 0.18)
  k.turn(P.alu, [[0, y0], [r, y0], [r, n], [r * 0.955, n + 0.18], [r * 0.955, n + 0.38], [r, n + 0.56], [r, H - e], [r - e * 0.3, H - e * 0.3], [r - e, H], [0, H]], 0, 0, 0, 44)
  // Feld am Minuspol: Kreisabschnitt
  const R = r - e, a = Math.acos(0.42), seg = Array.from({ length: 15 }, (_, i) => ({ x: R * Math.cos(-a + 2 * a * i / 14), y: R * Math.sin(-a + 2 * a * i / 14) }))
  k.slab(P.rubber, seg, H - 0.004, H + 0.001)
  const t = capText(p.f.value), lines = t.length ? t : marking(p.f.value, R * 1.2, R * 0.9)
  mark(p, H, { view: v, lines, l: R * 1.05, w: R * 1.25, x: -R * 0.28, on: P.alu, ink: 0x1c1c1e, bold: true })
}

// ---------- LEDs ----------

export function chipLED(p: Part): void {
  const v = twoPole(p, cathode(p)), { L, D, H, k } = v, t = clamp(L * 0.18, 0.06, 0.5), hb = Math.min(H * 0.45, 0.45), c = ledColor(p)
  k.box(P.white, L - 0.01, hb, D - 0.01, 0, 0, 0, 0.015)
  for (const s of [-1, 1]) k.box(P.gold, t, hb + 0.01, D, s * (L - t) / 2, 0, 0, 0.012)
  // Linse: vergossener Block mit abgeschrägten Stirnseiten; Farbe nur, wenn sie angegeben ist
  k.mold(paint(c ?? 0xf3efd9, 'lens'), L - 2 * t * 0.92, D * 0.96, hb, H, 0, 0, 0.18, 0.12)
  k.box(P.gold, D * 0.22, 0.012, D * 0.22, L * 0.05, hb + 0.002, 0)
  // Strich an der Kathode
  if (L >= 0.95) k.box(paint(0x1d7a3a), t * 0.4, 0.004, D * 0.8, -L / 2 + t * 0.55, hb + 0.009, 0)
}

export function led5050(p: Part): void {
  const { L, D, H, k, pk } = p, s = Math.min(L, D), c = ledColor(p), one = p.pins.find(isPin1) ?? p.pins[0]
  if (pk.style === 'dome') {
    const b = Math.min(0.7, H * 0.45), flat = H < 1.3, die = c ?? 0xf1c531
    k.box(P.white, L, flat ? H - 0.12 : b, D, 0, 0, 0, 0.03)
    for (const q of p.pins) { const a = sideOf(q, L, D); k.at(a.x(a.edge - 0.15), 0, a.z(a.edge - 0.15), a.deg).box(P.gold, 0.32, 0.06, a.width * 0.8) }
    k.box(paint(die, 'satin'), s * 0.62, 0.06, s * 0.62, 0, flat ? H - 0.13 : b, 0, 0.02)
    if (flat) { k.box(paint(0xf6e9a8, 'lens'), L * 0.94, 0.09, D * 0.94, 0, H - 0.09, 0, 0.02); return }
    const r = Math.min(s * 0.46, (H - b) / 0.92), prof: [number, number][] = [[r, b]]
    for (let i = 1; i <= 9; i++) { const a = i / 9 * Math.PI / 2; prof.push([r * Math.cos(a), b + (H - b) * Math.sin(a)]) }
    k.turn(paint(0xf8f6ea, 'lens'), prof, 0, 0, 0, 40); return
  }
  if (pk.style === 'side') {
    // strahlt zur Seite: Fenster gegenüber den Anschlüssen
    const v = facing(p, Math.abs(median(p.pins.map(q => q.z))) > 0.05 ? (median(p.pins.map(q => q.z)) > 0 ? 90 : 270) : L >= D ? 270 : 0)
    v.k.box(P.white, v.L, H, v.D, 0, 0, 0, 0.05); v.k.box(paint(c ?? 0xf4d64a, 'gloss'), v.L * 0.7, H * 0.6, 0.02, 0, H * 0.2, v.D / 2 - 0.008); leads(p, { form: 'flat', y: 0.1 }); return
  }
  // PLCC: weißes Gehäuse mit Reflektorwanne; die abgeschrägte Ecke liegt an Anschluss 1
  const two = p.pins.length <= 2, body = P.white, wall = clamp(s * 0.1, 0.12, 0.45), h1 = H * 0.42, ec = Math.min(0.5, s * 0.12)
  const cc: [number, number, number, number] = [0, 0, 0, 0]
  if (one && !two) cc[(one.x > 0 ? 1 : 0) + (one.z > 0 ? (one.x > 0 ? 1 : 3) : 0)] = ec
  k.box(body, L, h1, D, 0, 0.02, 0, 0.03)
  const window = two ? corner(L - 2.6 * wall, D - 2.6 * wall, s * 0.1, true) : circle(s / 2 - wall, 32)
  k.slab(body, corner(L - 0.06, D - 0.06, cc), h1, H, { holes: [window], top: 0.02 })
  if (two) k.slab(paint(c ?? 0xf5d23c, 'gloss'), corner(L - 2.6 * wall, D - 2.6 * wall, s * 0.1, true), h1, H - 0.05)
  else {
    const R = s / 2 - wall, smart = /WS28|SK68|APA10|SK98|XL-\d{4}|2812|6812/.test(p.name), y = h1 + 0.004
    k.slab(paint(0xd9d7cd, 'gloss'), circle(R, 32), h1, y)
    for (const a of [0, 1]) k.box(P.gold, R * 0.8, 0.012, R * 0.36, 0, y, (a - 0.5) * R * 0.86)
    if (smart) k.box(P.silicon, R * 0.42, 0.1, R * 0.5, -R * 0.38, y + 0.01, R * 0.1)
    const dies: [number, number, number][] = p.pins.length >= 4 && !c ? [[0.1, -0.42, 0xd43a2a], [0.42, 0.02, 0x2fae55], [0.1, 0.46, 0x3a63d8]] : [[0, 0, c ?? 0xf5d23c]]
    for (const [x, z, col] of dies) k.box(paint(col, 'gloss'), R * 0.17, 0.06, R * 0.17, x * R, y + 0.012, z * R)
    k.slab(paint(0xfffdf2, 'glass'), circle(R * 0.995, 32), H - 0.06, H - 0.03)
  }
  leads(p, { y: Math.min(0.5, H * 0.35), t: 0.12, width: w => w * 0.8 })
}

// ---------- Quarze ----------

export function crystalSMD(p: Part): void {
  const { L, D, H, k, pk } = p, s = Math.min(L, D)
  if (pk.style === 'hc49') {
    const v = facing(p, L >= D ? 270 : 0), b = Math.min(1, H * 0.24), r = (v.D - 0.5) / 2
    v.k.box(P.black, v.L, b, v.D, 0, 0.02, 0, 0.08)
    v.k.slab(P.nickel, corner(v.L - 1.1, v.D - 0.35, r + 0.05, true), b, b + 0.35, { top: 0.1 })
    v.k.slab(P.nickel, corner(v.L - 1.7, v.D - 0.95, r, true), b + 0.3, H, { top: 0.35 })
    leads(p, { form: 'flat', y: 0.1, t: 0.2 }); mark(p, H, { l: L >= D ? L * 0.62 : L * 0.5, w: L >= D ? D * 0.45 : D * 0.62, on: P.nickel }); return
  }
  if (pk.style === 'ceramic') {
    const v = facing(p, L >= D ? 270 : 0)
    v.k.box(paint(0xb9b2a2, 'matt'), v.L - 0.02, H - 0.02, v.D - 0.02, 0, 0.01, 0, 0.04)
    for (const q of v.pins) v.k.box(P.tin, clamp(q.l * 0.8, 0.2, v.L * 0.2), s > 1.8 ? H * 0.55 : H, v.D, clamp(q.x, -v.L / 2 + 0.2, v.L / 2 - 0.2), 0, 0, 0.02)
    if (s > 1.4) mark(p, H, { l: L * 0.8, w: D * 0.6, on: paint(0xb9b2a2, 'matt') }); return
  }
  const e = clamp(s * 0.07, 0.06, 0.3), b = H * 0.55, r = Math.min(0.5, s * 0.14)
  k.box(paint(0x3a342c, 'matt'), L, b, D, 0, 0, 0, 0.03)
  k.slab(P.gold, corner(L - e, D - e, r, true), b, b + H * 0.08)
  k.slab(P.steel, corner(L - 2 * e, D - 2 * e, r, true), b + H * 0.07, H, { top: Math.min(0.08, H * 0.12) })
  for (const q of p.pins) { const a = sideOf(q, L, D); k.at(a.x(a.edge), 0, a.z(a.edge), a.deg).box(P.gold, 0.05, b * 0.45, a.width * 0.7, -0.015) }
  if (s >= 1) { mark(p, H, { l: (L - 2 * e) * 0.8, w: (D - 2 * e) * 0.62, on: P.steel }); if (p.pins.length > 2) dot(p, H, L - 2 * e, D - 2 * e, P.steel) }
}
