// Bedrahtete Bauteile: Widerstände, Kondensatoren, Drosseln, LEDs, Sicherungen, Quarze, Relais, Anzeigen, Netzteile.
import type { Vec2 } from '@core/model'
import { arc, corner, P, paint, steps, type Paint, type V3 } from './kit'
import { capText, cathode, clamp, edges, facing, henryCode, isPin1, joint, leads, ledColor, legs, mark, marking, mean, ohmRings, openSide, plusPin, twoPole, type Part, type Pin, type View } from './part'
import { coil } from './ic'

const at = (q: Pin): V3 => [q.hole?.x ?? q.x, 0, q.hole?.z ?? q.z]
/** Draht vom Körper zur Bohrung, gebogen, mit Lötstelle */
function lead(p: Part, v: View, q: Pin, from: V3, r: number, over?: V3) {
  const [x, , z] = at(q)
  v.k.wire(P.tin, [from, ...(over ? [over] : []), [x, from[1], z], [x, q.hole ? -p.T - 1.1 : 0.05, z]].filter((a, i, l) => !i || Math.hypot(a[0] as number - (l[i - 1][0] as number), a[1] as number - (l[i - 1][1] as number), a[2] as number - (l[i - 1][2] as number)) > 0.05) as V3[], r, Math.min(1, from[1] * 0.6 + 0.2), 8)
  if (q.hole) joint(v, q, p.T, r)
}

// ---------- axiale Bauteile ----------

/** Zweipoler mit beliebigem Winkel zwischen den Bohrungen: x läuft vom ersten zum zweiten Anschluss */
function span(p: Part, first: Pin): { v: View; a: Pin; b: Pin } {
  const v = twoPole(p, first), i = p.pins.indexOf(first), a = v.pins[i], b = v.pins.find((q, j) => j !== i && q.num !== a.num) ?? v.pins.find((_, j) => j !== i) ?? a
  return { v, a, b }
}
const isDiode = (p: Part) => /Diode/i.test(p.pk.label) || /^D/i.test(p.f.ref) && !/Widerstand|Drossel|Kondensator/.test(p.pk.label)

/** Körper eines axialen Bauteils um die Achse x, Mitte im Ursprung von c (Hochachse = Bauteilachse, 0…len) */
function axialBody(p: Part, c: View['k'], len: number, d: number, kind: 'res' | 'diode' | 'glass' | 'coil' | 'cap') {
  const r = d / 2
  if (kind === 'glass') { c.turn(paint(0xc2571f, 'lens'), [[0, 0], [r * 0.7, 0], [r, r * 0.35], [r, len - r * 0.35], [r * 0.7, len], [0, len]]); c.cyl(P.tin, r * 0.5, len * 0.9, 0, len * 0.05, 0); c.cyl(P.black, r * 1.015, len * 0.14, 0, len * 0.14, 0); return }
  if (kind === 'diode') { c.cyl(P.epoxy, r, len, 0, 0, 0, Math.min(0.15, r * 0.12)); c.cyl(P.print, r * 1.012, len * 0.13, 0, len * 0.12, 0); return }
  if (kind === 'cap') { c.cyl(paint(0xc9a23c), r, len, 0, 0, 0, Math.min(0.4, r * 0.2)); return }
  // Widerstand: Kappen etwas dicker als die Mitte; Farbringe nur aus lesbarem Wert
  const green = kind === 'coil', body = green ? paint(0x4f8f5e) : /1%|0[.,]1%|0[.,]5%|METAL|MF/.test(p.name) ? paint(0x5a9fc4) : paint(0xd8c08c), k = len * 0.2, m = r * 0.86
  c.turn(body, [[0, 0], [r * 0.6, 0], [r * 0.95, r * 0.2], [r, r * 0.6], [r, k], [m, k + r * 0.35], [m, len - k - r * 0.35], [r, len - k], [r, len - r * 0.6], [r * 0.95, len - r * 0.2], [r * 0.6, len], [0, len]])
  const rings = green ? [] : ohmRings(p.f.value), w = len * 0.055, n = rings.length
  rings.forEach((q, i) => { const y = len * (n > 1 ? 0.12 + 0.7 * i / Math.max(3, n - 1) : 0.5), on = y < k || y + w > len - k; c.cyl(paint(q), (on ? r : m) * 1.018, w, 0, y - w / 2 + 0.02, 0) })
}

export function axial(p: Part): void {
  const { pk, H, name } = p, d0 = isDiode(p), first = d0 ? cathode(p) : p.pins.find(isPin1) ?? p.pins[0], { v, a, b } = span(p, first), { k, L, D } = v
  const kind = d0 ? (pk.style === 'glass' ? 'glass' : 'diode') : /Drossel/.test(pk.label) ? 'coil' : /Kondensator/.test(pk.label) ? 'cap' : 'res', wire = clamp(Math.min(a.hole?.l ?? 0.8, a.hole?.w ?? 0.8) * 0.36, 0.2, 0.75)
  if (pk.style === 'loop') {
    // Shunt aus blankem Widerstandsblech: Bügel
    const [xa, , za] = at(a), [xb] = at(b), w = Math.min(D, 4.8)
    k.at(0, 0, za).sheet(paint(0xa9774d, 'brushed'), [[xa, 0], [xa, H * 0.55], [xa + (xb - xa) * 0.18, H - 0.5], [xb - (xb - xa) * 0.18, H - 0.5], [xb, H * 0.55], [xb, 0]], 1, w)
    legs(v, p.T, 0.3); return
  }
  if (pk.style === 'can') {
    // stehend: Körper über einem Anschluss, der andere Draht führt oben herum
    const up = /CATHODEDOWN|ANODEUP/.test(name) ? a : /CATHODEUP|ANODEDOWN/.test(name) ? b : a, dn = up, other = dn === a ? b : a, [x, , z] = at(dn), [xo, , zo] = at(other), d = Math.min(D, L), y0 = 0.8, len = Math.max(1, H - y0 - (kind === 'res' || kind === 'coil' ? 1.4 : 1.2))
    // der Ring der Diode zeigt zum Draht seiner Seite
    const c = k.at(x, y0, z), flipBody = kind !== 'res' && kind !== 'coil' && dn === b
    axialBody(p, flipBody ? k.at(x, y0 + len, z).tilt(180) : c, len, d, kind)
    k.wire(P.tin, [[x, y0 + 0.1, z], [x, -p.T - 1.1, z]], wire, 0, 8)
    k.wire(P.tin, [[x, y0 + len - 0.1, z], [x, H - wire, z], [xo, H - wire, zo], [xo, -p.T - 1.1, zo]], wire, 0.9, 8)
    for (const q of [a, b]) if (q.hole) joint(v, q, p.T, wire); return
  }
  // liegend: Körper in der Mitte zwischen den Bohrungen, Drähte waagerecht heraus und rechtwinklig nach unten
  const za = at(a)[2], zb = at(b)[2], y = H - Math.min(D, H) / 2, len = L, zm = (za + zb) / 2
  if (pk.style === 'cement') {
    k.box(P.ceramic, len, H - 0.1, D, 0, 0.1, 0, 0.35)
    const w = /(\d+(?:[.,]\d+)?)\s*W(?![A-Z])/.exec(name)?.[1]; k.text({ lines: [...(w && !/\d\s*W/i.test(p.f.value) ? [`${w}W`] : []), ...marking(p.f.value, len * 0.7, D * 0.4, 1)].slice(0, 2), l: len * 0.8, w: D * 0.72, y: H, on: P.ceramic, max: 2.4 })
  } else if (/Shunt/.test(pk.label)) { k.box(paint(0xa9774d, 'brushed'), len, 1.4, D * 0.98, 0, H * 0.45, 0, 0.1); for (const s of [-1, 1]) k.box(P.brass, D * 0.45, H, D, s * (len / 2 - D * 0.225), 0, 0, 0.3) }
  else axialBody(p, k.at(-len / 2, y, zm).lie('x'), len, Math.min(D, H * 1.02), kind)
  lead(p, v, a, [-len / 2 + 0.1, y, zm], wire); lead(p, v, b, [len / 2 - 0.1, y, zm], wire)
}

// ---------- Elkos ----------

const SLEEVES: [RegExp, number][] = [[/RUBYCON|ZLH|YXF/, 0x1d1a2e], [/PANASONIC|EEU|FR\b/, 0x15161a], [/NICHICON|UPW|UHE/, 0x2b1d14]]
/** Becher mit Schrumpfschlauch: Streifen am Minuspol, Alu-Deckel mit Kreuzkerbe. c: Achse nach oben, Unterkante 0 */
export function canBody(c: View['k'], r: number, h: number, minus: number, sleeve: Paint) {
  const e = Math.min(0.8, r * 0.14), n = Math.min(2.4, h * 0.13)
  c.turn(sleeve, [[0, 0.02], [r * 0.9, 0.02], [r * 0.98, 0.3], [r, n * 0.6], [r * 0.93, n], [r, n * 1.45], [r, h - e], [r - e * 0.35, h - e * 0.35], [r - e, h - 0.02], [r - e * 1.6, h - 0.05]], 0, 0, 0, steps(r))
  c.cyl(P.alu, r - e * 1.5, 0.05, 0, h - 0.07, 0)
  if (r >= 2.4) for (const q of [0, 90]) c.at(0, 0, 0, q + 45).box(P.darkGrey, r * 1.2, 0.012, Math.max(0.12, r * 0.045), 0, h - 0.022)
  // heller Streifen mit Minuszeichen
  const w = 0.62
  c.turn(paint(0xc9ccd0), [[r + 0.012, n * 1.5], [r + 0.012, h - e]], 0, 0, 0, 10, minus - w / 2, w)
  const m = Math.max(2, Math.round(h / Math.max(3.4, r * 0.9)))
  for (let i = 0; i < m; i++) c.turn(P.black, [[r + 0.022, n * 1.6 + (h - n * 1.6 - e) * (i + 0.3) / m], [r + 0.022, n * 1.6 + (h - n * 1.6 - e) * (i + 0.62) / m]], 0, 0, 0, 3, minus - w * 0.12, w * 0.24)
}
export function elecTHT(p: Part): void {
  const { pk, H, name } = p, sl = paint(SLEEVES.find(e => e[0].test(name))?.[1] ?? 0x1a2650, 'gloss'), t = capText(p.f.value), lines = t.length ? [t[0] + (/n$/.test(t[0]) ? 'F' : 'µF'), ...t.slice(1)] : marking(p.f.value, 8, 4, 2), plus = plusPin(p)
  if (pk.style === 'can') { axial(p); return }
  if (pk.flat && pk.open === undefined && !/RADIAL/.test(name)) {
    // axialer Elko: Drähte an beiden Enden, Sicke am Pluspol
    const { v, a, b } = span(p, plus), { k, L, D } = v, r = Math.min(D, H) / 2, y = H - r, c = k.at(-L / 2, y, 0).lie('x')
    if (/C_AXIAL|FILM/.test(name) && !/CP_/.test(name)) c.cyl(paint(0xc99a2e), r, L, 0, 0, 0, Math.min(0.6, r * 0.2))
    else { canBody(c, r, L, 1.95, sl); c.cyl(P.rubber, r * 0.8, 0.05, 0, 0, 0) }
    mark(p, H, { view: v, lines, l: L * 0.5, w: r * 1.1, x: L * 0.06, on: sl })
    lead(p, v, a, [-L / 2 + 0.05, y, 0], 0.32); lead(p, v, b, [L / 2 - 0.05, y, 0], 0.32); return
  }
  if (pk.flat) {
    // liegender Radial-Elko: Anschlüsse hinten, Becher nach vorn
    const v = facing(p, openSide(p)), { k, L, D } = v, pz = Math.max(...v.pins.map(q => (q.hole?.z ?? q.z))), r = Math.min(L, H) / 2, z0 = Math.max(-D / 2, pz + 1.2), len = D / 2 - z0, i = p.pins.indexOf(plus), m = v.pins.find((_, j) => j !== i)
    const c = k.at(0, r, z0).lie('z'); canBody(c, r, len, (m?.x ?? 1) > 0 ? 0 : Math.PI, sl)
    p.k.text({ lines, l: Math.min(len * 0.6, L), w: r, ...rot(v, 0, (z0 + D / 2) / 2), y: H, turn: Math.abs(Math.sin(v.turn * Math.PI / 180)) > 0.5 ? 0 : -90, on: sl })
    for (const q of v.pins) { const x0 = clamp(q.x, -r * 0.7, r * 0.7); lead(p, v, q, [x0, r, z0 + 0.1], 0.3) } return
  }
  const { k, L, D } = p, r = Math.min(L, D) / 2, hb = 0.25, minus = p.pins.find(q => q !== plus && q.num !== plus.num), a = minus ? Math.atan2(minus.z - (plus.z + minus.z) / 2, minus.x - (plus.x + minus.x) / 2) : 0
  const c = k.at(0, hb, 0); canBody(c, r, H - hb, a, sl); k.cyl(P.rubber, r * 0.82, hb + 0.03, 0, 0, 0)
  if (r >= 1.8) for (const q of [a + Math.PI * 0.62, a - Math.PI * 0.62]) k.textRound({ lines, l: r * 1.7, w: Math.min(H * 0.3, r * 1.1), r, y: H * 0.56, mid: q * 180 / Math.PI, on: sl, max: 2.6 })
  legs(p, p.T, 0.4, { fill: 0.62 })
}
const rot = (v: View, u: number, w: number) => { const a = v.turn * Math.PI / 180; return { x: u * Math.cos(a) + w * Math.sin(a), z: -u * Math.sin(a) + w * Math.cos(a) } }

// ---------- radiale Bauteile ----------

export function radial(p: Part): void {
  const { pk, H, name } = p, along = p.L >= p.D ? 270 : 0
  const st = pk.style ?? 'box', wire = clamp(mean(p.pins.map(q => q.hole ? Math.min(q.hole.l, q.hole.w) : 0.8)) * 0.34, 0.2, 0.9)
  if (st === 'disc') {
    const v = facing(p, along), { k, L, D } = v, bead = /Tantal/.test(pk.label), r = L / 2, y = H - r, body = bead ? paint(0xd98f1c, 'gloss') : /Varistor/.test(pk.label) ? paint(0x1f4fa6, 'gloss') : /Sicherung/.test(pk.label) ? paint(0xe0b21a, 'gloss') : /Heißleiter/.test(pk.label) ? paint(0x2f3b33, 'gloss') : /[XY][12]\b|SAFETY/.test(name) ? paint(0x2f66b5, 'gloss') : paint(0xc07a30, 'gloss')
    if (bead) { const R = Math.min(L, D) / 2, y0 = Math.max(1, H - R * 3), n = 10; k.turn(body, [[0, y0], [R * 0.45, y0 + 0.1], ...Array.from({ length: n + 1 }, (_, i): [number, number] => { const a = -0.55 + (Math.PI / 2 + 0.55) * i / n; return [R * Math.cos(a), H - R + R * Math.sin(a)] })], 0, 0, 0, 32); for (const q of v.pins) lead2(p, v, q, y0 + 0.4, wire); const pl = v.pins[p.pins.indexOf(plusPin(p))]; k.textRound({ lines: ['+', ...capText(p.f.value)].slice(0, 2), l: R * 1.2, w: R, r: R * 0.985, y: H - R, mid: pl && pl.x > 0 ? 60 : 120, on: body, ink: 0x3a1c08, bold: true }); return }
    // Scheibe: flach gerundet, unten läuft der Lack an den Drähten herunter
    const t = Math.min(D, L) / 2, f = Math.min(t * 0.92, r * 0.5), prof: [number, number][] = [[0, -t], [r - f, -t]], n = 5
    for (let i = 0; i <= n * 2; i++) { const a = -Math.PI / 2 + Math.PI * i / (n * 2); prof.push([r - f + f * Math.cos(a), t * Math.sin(a)]) }
    prof.push([0, t]); k.at(0, y, 0).lie('z').turn(body, prof, 0, 0, 0, steps(r) + 4)
    const xs = v.pins.map(q => q.hole?.x ?? q.x), zs = v.pins.map(q => q.hole?.z ?? q.z)
    v.pins.forEach((q, i) => { const x = clamp(xs[i], -r * 0.8, r * 0.8), dy = Math.sqrt(Math.max(0, r * r - x * x)), z = clamp(zs[i], -t * 0.6, t * 0.6), low = y - dy; k.cyl(body, wire * 1.7, Math.min(1.2, Math.max(0.3, low * 0.6)) + r * 0.25, x, Math.max(0.35, low - Math.min(1.2, low * 0.6)), z, 0.1, 10); lead2(p, v, q, y - dy * 0.6, wire, x, z) })
    const t2 = capText(p.f.value), txt = /kondensator/i.test(pk.label) ? discCode(p.f.value) : marking(p.f.value, r * 1.3, r, 2)
    if (r > 1.6) k.textFront({ lines: txt.length ? txt : t2, l: r * 1.25, w: r * 0.95, y, z: t, on: body }); return
  }
  if (st === 'film') {
    const v = facing(p, along), { k, L, D } = v, power = /widerstand/i.test(pk.label), body = power ? P.ceramic : /X2|X1|Y2|R46|B3292|MKP_?X/.test(name) ? paint(0xd9a520) : /MKT|B3252|R82/.test(name) ? paint(0x2a5fae) : paint(0x9d221c)
    k.box(body, L, H - 0.35, D, 0, 0.35, 0, Math.min(0.35, D * 0.08)); for (const s of [-1, 1]) k.box(body, 0.6, 0.4, D * 0.8, s * (L / 2 - 0.6))
    const t = marking(p.f.value, L * 0.8, D * 0.7, 2); mark(p, H, { view: v, lines: t, l: L * 0.82, w: D * 0.72, on: body, max: 2.2 }); k.textFront({ lines: t, l: L * 0.8, w: (H - 0.4) * 0.45, y: H * 0.55, z: D / 2, on: body, max: 2.6 }); legs(v, p.T, 0.5, { fill: 0.7 }); return
  }
  if (st === 'toroid') return toroid(p, wire)
  if (st === 'choke') return choke(p, wire)
  if (st === 'drum') {
    // stehende Drossel: Ferrit-Rollenkern, Wicklung im Schrumpfschlauch
    const { k, L, D } = p, r = Math.min(L, D) / 2, y0 = Math.min(0.6, H * 0.05), f = Math.min(1.4, H * 0.12), big = r > 8, turns = Math.max(4, Math.round((H - y0 - 2 * f) / 1.1)), dy = (H - y0 - 2 * f) / turns, prof: [number, number][] = []
    k.cyl(P.core, r * 0.97, f, 0, y0, 0, 0.1); k.cyl(P.core, r * 0.97, f, 0, H - f, 0, 0.15)
    if (big) { for (let i = 0; i <= turns * 2; i++) prof.push([r * (i % 2 ? 0.9 : 0.84), y0 + f + i * dy / 2]); k.turn(P.wire, prof, 0, 0, 0, 44) } else k.cyl(paint(0x1b1c20, 'satin'), r, H - y0 - 2 * f + 0.6, 0, y0 + f - 0.3, 0, 0.25)
    const code = henryCode(p.f.value); k.text({ lines: code ? [code] : marking(p.f.value, r * 1.2, r * 0.8, 2), l: r * 1.2, w: r * 0.7, y: H, on: P.core }); legs(p, p.T, y0 + 0.2, { fill: 0.7 }); return
  }
  // unbekanntes bedrahtetes Bauteil: neutraler Körper mit Wert
  const { k, L, D } = p, body = /widerstand/i.test(pk.label) ? P.ceramic : P.grey
  k.box(body, L, H - 0.5, D, 0, 0.5, 0, Math.min(0.6, Math.min(L, D) * 0.1)); if (Math.min(L, D) >= 1.8) mark(p, H, { on: body }); else { const v = facing(p, along); v.k.textFront({ lines: marking(p.f.value, v.L * 0.8, H * 0.4), l: v.L * 0.8, w: H * 0.4, y: H * 0.55, z: v.D / 2, on: body }) }
  legs(p, p.T, 0.7); leads(p, { form: 'flat', y: 0.1 })
}
/** gerader Draht vom Körper zur Bohrung, unten leicht gespreizt */
function lead2(p: Part, v: View, q: Pin, y: number, r: number, x0?: number, z0?: number) {
  const [x, , z] = at(q), a = x0 ?? x, b = z0 ?? z
  v.k.wire(P.tin, (Math.hypot(a - x, b - z) > 0.15 && y > 0.8 ? [[a, y, b], [a, Math.min(y * 0.7, 1.6), b], [x, 0.3, z], [x, q.hole ? -p.T - 1.1 : 0, z]] : [[x, y, z], [x, q.hole ? -p.T - 1.1 : 0, z]]) as V3[], r, 0.2, 8); if (q.hole) joint(v, q, p.T, r)
}
/** Aufdruck eines Keramikkondensators: „104" = 100 nF */
function discCode(value: string): string[] {
  const t = capText(value); if (!t.length) return []
  const pf = (/n$/.test(t[0]) ? parseFloat(t[0]) / 1000 : parseFloat(t[0])) * 1e6, e = Math.floor(Math.log10(pf) + 1e-9) - 1
  return pf < 10 ? [String(+pf.toFixed(1))] : e < 0 || e > 9 ? [] : Math.abs(pf / 10 ** e - Math.round(pf / 10 ** e)) < 0.02 ? [String(Math.round(pf / 10 ** e)) + e, ...t.slice(1)] : []
}

/** Ringkern mit Kupferwicklung, liegend oder stehend; bei vier Anschlüssen zwei getrennte Wicklungen */
function toroid(p: Part, wire: number) {
  const { L, D, H, pk, k } = p, two = p.pins.length >= 4
  if (pk.flat) { const R = Math.min(L, D) / 2; ringCore(k.at(0, 0.4, 0), R, Math.min(R * 0.5, (H - 0.4) / 2), H - 0.4, two); if (L > D * 1.15 || D > L * 1.15) k.box(P.black, L, 0.4, D, 0, 0, 0, 0.1); legs(p, p.T, 1.5, { d: wire * 2 }); return }
  const v = facing(p, L >= D ? 270 : 0), y0 = Math.max(0.6, H - v.L), R = Math.min(v.L, H - y0) / 2, t = v.D
  v.k.box(P.black, v.L * 0.8, Math.max(0.6, y0 * 0.9), v.D * 0.9, 0, 0, 0, 0.15)
  ringCore(v.k.at(0, y0 + R, -t / 2).lie('z'), R, R * 0.42, t, two, true); legs(v, p.T, 1.5, { d: wire * 2 })
}
/** Kern (Außenradius R samt Wicklung, Querschnittsbreite 2c, Höhe h ab 0) mit einzelnen Windungen */
function ringCore(c: View['k'], R: number, w: number, h: number, two: boolean, bottom = false) {
  const dw = clamp(R * 0.075, 0.25, 0.9), Ro = R - dw, Ri = Math.max(R * 0.32, R - w * 2 + dw), rm = (Ro + Ri) / 2, half = (Ro - Ri) / 2
  c.turn(paint(two ? 0x2f6a45 : 0xd2b03a, 'satin'), [[Ri, dw], [Ro, dw], [Ro, h - dw], [Ri, h - dw], [Ri, dw]], 0, 0, 0, steps(R))
  const n = Math.max(10, Math.floor(2 * Math.PI * Ri / (dw * 1.25)))
  for (let i = 0; i < n; i++) {
    const a = i / n * 360, s = Math.abs(((a % 180) + 180) % 180 - (bottom ? 90 : 0)), gap = two ? Math.min(s, 180 - s) < 20 : Math.abs(((a - (bottom ? 270 : 0)) % 360 + 540) % 360 - 180) < 22
    if (gap) continue
    // Windung: Rechteck mit runden Ecken um den Querschnitt
    const X = half + dw * 0.5, Y0 = dw * 0.45, Y1 = h - dw * 0.45, pts: V3[] = [[rm - X, Y0, 0], [rm + X, Y0, 0], [rm + X, Y1, 0], [rm - X, Y1, 0], [rm - X, Y0 - 0.01, 0]]
    c.at(0, 0, 0, a).wire(P.wire, pts, dw * 0.5, dw * 0.8, 5)
  }
}
/** Netzdrossel: Rahmenkern mit einer oder zwei Wicklungen */
function choke(p: Part, wire: number) {
  const { L, D, H } = p, v = facing(p, L >= D ? 270 : 0), { k } = v, s = Math.max(L, D) / Math.min(L, D)
  if (s > 2.2) {
    // lang und schmal: Stabkern liegend bzw. Spule auf Trägerplatte
    const r = Math.min(v.D, H) / 2 * 0.92, y = H - r, n = Math.max(6, Math.round(v.L * 0.7 / Math.max(0.5, r * 0.22))), prof: [number, number][] = [], len = v.L * 0.72
    k.at(-v.L / 2 + 0.5, y, 0).lie('x').cyl(P.core, r * 0.72, v.L - 1); for (let i = 0; i <= 2 * n; i++) prof.push([r * (i % 2 ? 1 : 0.9), i * len / (2 * n)]); k.at(-len / 2, y, 0).lie('x').turn(P.wire, prof, 0, 0, 0, 24); if (y - r > 0.8) k.box(P.black, v.L * 0.9, y - r * 0.8, v.D * 0.6, 0, 0, 0, 0.1); legs(v, p.T, y * 0.6, { d: wire * 2 }); return
  }
  const cm = /kompensiert/i.test(p.pk.label) || p.pins.length >= 4, b = Math.min(2, H * 0.12)
  if (!cm && Math.min(L, D) > 7 && H >= Math.min(v.L, v.D) * 0.8) { coil(v, 0.2, H); legs(v, p.T, 1, { d: wire * 2 }); return }
  if (Math.min(L, D) > 7) {
    k.box(P.black, v.L, b, v.D, 0, 0, 0, 0.3); const R = Math.min(v.L, v.D) / 2 * 0.98
    if (H < R * 1.6) ringCore(k.at(0, b, 0), R, Math.min(R * 0.5, (H - b) / 2), H - b, cm)
    else { // UU-Kern: zwei Wickel nebeneinander
      const w = v.L * 0.44, y0 = b, h = H - b, n = Math.max(5, Math.round(h * 0.6 / 1)), prof = (r: number): [number, number][] => Array.from({ length: 2 * n + 1 }, (_, i) => [r * (i % 2 ? 1 : 0.92), h * 0.2 + i * h * 0.6 / (2 * n)])
      k.box(P.core, v.L * 0.96, h * 0.2, v.D * 0.5, 0, y0, 0, 0.2); k.box(P.core, v.L * 0.96, h * 0.2, v.D * 0.5, 0, H - h * 0.2, 0, 0.2)
      for (const q of cm ? [-1, 1] : [0]) { const r = Math.min(cm ? w / 2 : v.L * 0.42, v.D / 2 * 0.98); k.turn(P.wire, prof(r), q * v.L * 0.25, y0, 0, 32); for (const y of [0.19, 0.79]) k.cyl(P.black, r * 1.0, h * 0.03, q * v.L * 0.25, y0 + h * y, 0) } }
  } else { k.box(P.ferrite, v.L, H - 0.4, v.D, 0, 0.4, 0, Math.min(v.L, v.D) * 0.12); mark(p, H, { on: P.ferrite }) }
  legs(v, p.T, b + 0.4, { d: wire * 2 })
}

// ---------- LEDs ----------

export function ledTHT(p: Part): void {
  const { pk, H } = p, c = ledColor(p), lens = paint(c ?? 0xeef2ee, 'lens'), box = pk.style === 'box', kat = p.pins.length === 2 ? cathode(p) : undefined
  /** Linse mit Achse nach oben: Bund, Zylinder, Kuppel; am Bund eine Abflachung an der Kathode */
  const bulb = (k: View['k'], R: number, h: number, flatAt?: number, near = 0.86) => {
    const r = R * 0.862, b = Math.min(1, h * 0.14), n = 8, dome: [number, number][] = Array.from({ length: n + 1 }, (_, i) => [r * Math.cos(i / n * Math.PI / 2), h - r + r * Math.sin(i / n * Math.PI / 2)])
    if (flatAt === undefined) k.cyl(lens, R, b); else { const a = Math.acos(clamp(near, 0.7, 0.999)) * 180 / Math.PI; k.slab(lens, arc(R, flatAt + a, flatAt + 360 - a, 28), 0, b, { smooth: 20 }) }
    k.turn(lens, [[r, b], ...dome], 0, 0, 0, 32)
    // Reflektorbecher und Bonddraht schimmern durch
    k.turn(P.tin, [[0.25, b], [r * 0.45, h * 0.38], [r * 0.4, h * 0.38], [0.2, h * 0.3], [0, h * 0.3]], 0, 0, 0, 14); k.box(P.tin, r * 0.3, h * 0.34, 0.3, r * 0.55, b)
  }
  if (pk.flat) {
    // liegend: Achse waagerecht, Beine gebogen
    const v = facing(p, openSide(p)), { k, L, D } = v, pz = Math.max(...v.pins.map(q => q.hole?.z ?? q.z)), R = Math.min(L, H) / 2, z1 = D / 2, len = box ? Math.min(7, z1 - pz - 0.8) : Math.min(R * 3.2, z1 - pz - 0.4), z0 = z1 - Math.max(1.5, len), y = box ? H - Math.min(1, H / 2) : H - R
    if (box) k.box(lens, L, Math.min(2, H), z1 - z0, 0, H - Math.min(2, H), (z0 + z1) / 2, 0.12); else bulb(k.at(0, y, z0).lie('z'), R, z1 - z0)
    for (const q of v.pins) lead(p, v, q, [clamp(q.x, -1.27, 1.27), y, z0 + 0.2], 0.25); return
  }
  const { k, L, D } = p
  if (box) { const h = Math.min(H - 0.8, 7.2), y0 = H - h; k.box(lens, L, h, D, 0, y0, 0, 0.15); k.box(lens, L * 1.0, 0.8, D * 1.0, 0, y0); legs(p, p.T, y0 + h * 0.35, { d: 0.5, shape: 'square' }); return }
  // Umriss mit Abflachung: der Bund hat den größeren Durchmesser, die flache Seite liegt an der Kathode
  const cut = Math.abs(L - D) > 0.1 && Math.abs(L - D) < 0.3 * Math.max(L, D) && !!kat, R = (cut ? Math.max(L, D) : Math.min(L, D)) / 2, y0 = H > R * 4 ? Math.min(3, H - R * 2.6) : 0.4
  const inX = L < D, off = cut ? R - Math.min(L, D) / 2 : 0, s = cut ? Math.sign(inX ? kat!.x : kat!.z) || -1 : 1, near = cut ? (2 * R - 2 * off - R) / R : 0.86
  bulb(k.at(inX ? s * off : 0, y0, inX ? 0 : s * off), R, H - y0, cut ? (inX ? (s > 0 ? 0 : 180) : s > 0 ? 90 : 270) : kat ? Math.atan2(kat.z, kat.x) * 180 / Math.PI : undefined, near); legs(p, p.T, y0 + 0.2, { d: 0.5, shape: 'square' })
}

// ---------- Sicherungen ----------

/** Glasrohrsicherung um die Achse x: Mitte im Ursprung von k */
function glassFuse(k: View['k'], len: number, r: number) {
  const c = k.at(-len / 2, 0, 0).lie('x'), cap = Math.min(6, len * 0.26)
  c.cyl(P.glass, r * 0.92, len - 2 * cap, 0, cap, 0, 0, 24); c.cyl(P.tin, 0.12, len - 2 * cap, 0, cap, 0, 0, 6)
  for (const y of [0, len - cap]) c.cyl(P.steel, r, cap, 0, y, 0, 0.25, 28)
}
/** Farbe einer Kfz-Flachsicherung nach Nennstrom (ISO 8820-3) */
const BLADE: Record<string, number> = { '1': 0x2b2b2b, '2': 0x9aa0a4, '3': 0x7a4fa3, '4': 0xe08aa8, '5': 0xc98f52, '7.5': 0x7a4a24, '10': 0xc4231b, '15': 0x2f7fd0, '20': 0xe9c71c, '25': 0xeceae2, '30': 0x2f9a48, '35': 0x1f8f8f, '40': 0xe07a1c }
export function fuseTHT(p: Part): void {
  const { pk, H, name } = p, st = pk.style, amp = /(\d+(?:[.,]\d+)?)\s*A(?![A-Z0-9])/.exec(p.f.value.toUpperCase())?.[1].replace(',', '.')
  const v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D } = v
  if (st === 'blade') {
    // zwei Federklemmen, darin die Flachsicherung in der Farbe ihres Nennstroms
    const body = paint(BLADE[amp ?? ''] ?? 0xb9bdc0, 'lens'), w = Math.min(L * 0.94, 19.1), t = Math.min(D * 0.55, 3.6), y0 = H * 0.42, hc = Math.min(6.7, H * 0.62)
    for (const s of [-1, 1]) for (const q of [-1, 1]) { k.box(P.tin, L * 0.27, hc, 0.45, s * (L / 2 - L * 0.135), 0, q * (D / 2 - 0.23), 0.04); k.box(P.tin, L * 0.27, 0.45, D * 0.74, s * (L / 2 - L * 0.135), 0.05, 0, 0.04) }
    for (const s of [-1, 1]) k.box(P.tin, w * 0.27, H * 0.5, 0.7, s * w * 0.33, 0.5, 0, 0.04)
    k.box(body, w, H - y0, t, 0, y0, 0, 0.4); if (amp) k.text({ lines: [amp], l: w * 0.4, w: t * 0.86, y: H, ink: 0xffffff, bold: true }); legs(v, p.T, 0.4, { k: P.tin }); return
  }
  if (st === 'box') {
    // Kleinsicherung im Kunststoffbecher
    const round = Math.abs(L - D) < 1.2; if (round) k.cyl(P.epoxy, Math.min(L, D) / 2, H - 0.8, 0, 0.8, 0, 0.4, 36); else k.box(P.epoxy, L, H - 0.8, D, 0, 0.8, 0, 0.4)
    mark(p, H, { l: L * 0.7, w: D * 0.6 }); legs(v, p.T, 1.2, { fill: 0.6 }); return
  }
  const tr5 = /TR5|TE5/.test(name), closed = /CLOSED|PTF|0?456|FUP|FAB|FX045/.test(name) && st !== 'clip'
  if (tr5) { k.cyl(P.black, Math.min(L, D) / 2, H, 0, 0, 0, 0.3, 36); for (const x of [-1.27, 1.27]) k.cyl(P.hole, 0.6, 0.01, x, H - 0.004, 0, 0, 12); legs(v, p.T, 0.4); return }
  if (/VERTICAL/.test(name) && H > 18) { const r = Math.min(L, D) / 2; k.cyl(P.black, r, H * 0.7, 0, 0, 0, 0.3, 36); k.cyl(P.black, r * 0.86, H * 0.3, 0, H * 0.7, 0, 0.6, 24); k.box(P.hole, r * 1.1, 0.02, 1.2, 0, H - 0.01); legs(v, p.T, 0.6); return }
  if (closed && D > 11) {
    // geschlossener Halter: Gehäuse mit Schraubkappe an der Stirnseite
    k.box(P.black, L * 0.8, H, D, -L * 0.1, 0, 0, 0.6); const c = k.at(L * 0.3, H * 0.5, 0).lie('x'); c.cyl(P.black, Math.min(D, H) * 0.42, L * 0.2, 0, 0, 0, 0.6, 28); c.box(P.hole, Math.min(D, H) * 0.6, 0.02, 1.4, 0, L * 0.2 - 0.01); mark(p, H, { view: v, l: L * 0.6, w: D * 0.5, x: -L * 0.1 }); legs(v, p.T, 0.6); return
  }
  // offener Halter: Sockel, zwei Federklammern, Glassicherung
  const big = L > 34, r = Math.min(big ? 3.15 : 2.6, D * 0.42, H * 0.36), len = Math.min(big ? 32 : 20, L * 0.95), y = H - r - 0.05, b = st === 'clip' && !v.pins.some(q => q.hole && Math.abs(q.x) < L * 0.2) && D > 8 ? Math.min(2.5, H * 0.2) : 0
  if (b) k.box(P.black, L, b, D, 0, 0, 0, 0.3)
  for (const s of [-1, 1]) {
    const x = s * (len / 2 - 2.9)
    for (const q of [-1, 1]) k.at(x, 0, 0, q > 0 ? -90 : 90).sheet(P.nickel, [[0.2, b + 0.2], [r * 0.75, b + 0.4], [r + 0.12, y - r * 0.6], [r + 0.16, y], [r * 0.82, y + r * 0.55], [Math.min(D / 2, r * 1.15), Math.min(H, y + r * 0.98)]], 0.35, 4.6)
    k.box(P.nickel, 5, 0.35, Math.max(2, r * 1.6), x, b + 0.05, 0, 0.03); if (!b && D > r * 2.4) k.box(P.nickel, 5, 0.35, D * 0.98, x, 0.02, 0, 0.03)
  }
  if (len < L - 1) for (const s of [-1, 1]) k.box(P.nickel, 0.35, y + r * 0.6, Math.min(D * 0.6, 4), s * (L / 2 - 0.18), 0, 0, 0.03)
  glassFuse(k.at(0, y, 0), len, r); legs(v, p.T, b + 0.4, { k: P.nickel })
}

// ---------- Quarze ----------

export function crystalTHT(p: Part): void {
  const { pk, H, name } = p, st = pk.style ?? 'hc49'
  if (st === 'osc') {
    if (Math.min(p.L, p.D) < 4) { p.k.box(paint(0x20262c, 'lens'), p.L, H - 0.6, p.D, 0, 0.6, 0, 0.3); legs(p, p.T, 0.8); return }
    // Metallgehäuse im DIP-Raster: drei runde Ecken, die scharfe an Anschluss 1
    const { k, L, D } = p, one = p.pins.find(isPin1) ?? p.pins[0], c: [number, number, number, number] = [2, 2, 2, 2]; c[one.x > 0 ? (one.z > 0 ? 2 : 1) : one.z > 0 ? 3 : 0] = 0
    k.slab(P.steel, corner(L, D, c, true), 0.5, 1.2); k.slab(P.steel, corner(L - 0.9, D - 0.9, c.map(q => q * 0.8) as typeof c, true), 1.1, H, { top: 0.35, smooth: 40 }); legs(p, p.T, 0.6, { k: P.gold }); mark(p, H, { on: P.steel, l: L * 0.7, w: D * 0.6 }); return
  }
  if (st === 'cylinder') {
    if (pk.flat) {
      const cx = mean(p.pins.map(q => q.x)), cz = mean(p.pins.map(q => q.z)), v = facing(p, Math.abs(cx) > Math.abs(cz) ? (cx > 0 ? 180 : 0) : cz > 0 ? 90 : 270), { k, L, D } = v, r = Math.min(L, H) / 2, pz = Math.max(...v.pins.filter(q => q.hole).map(q => q.hole!.z), -D / 2), z0 = Math.min(D / 2 - 3, Math.max(-D / 2 + 1, pz + 0.8))
      const c = k.at(0, r, z0).lie('z'), len = D / 2 - z0; c.turn(P.nickel, [[0, 0], [r, 0], [r, len - r * 0.5], [r * 0.8, len - r * 0.12], [r * 0.5, len], [0, len]]); c.cyl(P.black, r * 0.7, 0.02, 0, -0.012, 0)
      for (const q of v.pins) if (q.hole) lead(p, v, q, [clamp(q.x, -r * 0.4, r * 0.4), r, z0], 0.15); return
    }
    const { k, L, D } = p, r = Math.min(L, D) / 2, y0 = H > 4 * r ? Math.min(1.2, H * 0.15) : 0.3, c = k.at(0, y0, 0), len = H - y0
    c.turn(P.nickel, [[0, 0], [r, 0], [r, len - r * 0.5], [r * 0.8, len - r * 0.12], [r * 0.5, len], [0, len]]); for (const q of p.pins) { const s = Math.min(1, r * 0.45 / Math.max(0.01, Math.hypot(q.x, q.z))); lead2(p, p, q, y0 + 0.2, 0.15, q.x * s, q.z * s) } return
  }
  if (st === 'ceramic') {
    const v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D } = v, y0 = Math.min(1.5, H * 0.18), h = Math.min(H - y0, Math.max(L * 0.95, H * 0.7)), body = paint(0xcf7a1f, 'gloss')
    k.box(body, L, h, D, 0, H - h, 0, Math.min(D * 0.3, 0.7)); k.textFront({ lines: marking(p.f.value, L * 0.8, h * 0.5), l: L * 0.8, w: h * 0.5, y: H - h * 0.5, z: D / 2, on: body, ink: 0x2a1405 }); legs(v, p.T, H - h + 0.4, { fill: 0.65 }); return
  }
  // HC-49 & Verwandte: Becher mit ovalem Grundriss und Bodenrand
  const lie = !!pk.flat, two = p.pins.filter(q => q.hole).slice(0, 2), body = (k: View['k'], l: number, w: number, h: number) => { const f = Math.min(0.5, h * 0.08); k.slab(P.nickel, corner(l, w, w / 2, true), 0, f, { top: 0.05 }); k.slab(P.nickel, corner(l - 0.7, w - 0.7, (w - 0.7) / 2, true), f - 0.05, h, { top: Math.min(0.5, w * 0.14) }) }
  if (lie) {
    const cx = mean(two.map(q => q.x)), cz = mean(two.map(q => q.z)), v = facing(p, Math.abs(cx) > Math.abs(cz) ? (cx > 0 ? 180 : 0) : cz > 0 ? 90 : 270), { k, L, D } = v, sig = v.pins.filter(q => q.hole), pz = Math.max(...sig.slice(0, 2).map(q => q.hole!.z), -D / 2), z0 = Math.min(D / 2 - 2, Math.max(-D / 2 + 0.8, pz + 0.9))
    // liegt flach: Hochachse zeigt nach vorn, der ovale Querschnitt steht quer
    body(k.at(0, H / 2, z0).lie('z'), Math.min(L, 21), H, D / 2 - z0); mark(p, H, { view: v, l: L * 0.7, w: (D / 2 - z0) * 0.5, z: (z0 + D / 2) / 2, on: P.nickel })
    for (const q of sig.slice(0, 2)) lead(p, v, q, [q.hole!.x, H / 2, z0 + 0.05], 0.21); return
  }
  const v = facing(p, p.L >= p.D ? 270 : 0), y0 = H < 6 ? 0.15 : 0.4; body(v.k.at(0, y0, 0), v.L, v.D, H - y0); legs(v, p.T, y0 + 0.1, { d: 0.45 }); if (/TO-92/.test(name)) return
  mark(p, H, { view: v, l: v.L * 0.74, w: v.D * 0.5, on: P.nickel }); if (H > 7) v.k.textFront({ lines: marking(p.f.value, v.L * 0.66, H * 0.3), l: v.L * 0.66, w: H * 0.3, y: H * 0.56, z: v.D / 2 - 0.35, on: P.nickel })
}

// ---------- Relais, Netzteile, Übertrager, Anzeigen ----------

export function relay(p: Part): void {
  const { L, D, H, k, name } = p, body = /SRD|SONGLE|JQC|HK19|SRS|HF115|T73|JZC/.test(name) ? paint(0x1d55b5) : /FINDER/.test(name) ? paint(0x2b86ae) : /SCHRACK|TIANBO|OMRON_G2R|G2R|RT\d/.test(name) ? paint(0xdfe1dc) : /G5V|G6|TQ2|EC2|HFD|FTR|AXICOM|IM0/.test(name) ? paint(0xd7892a) : P.black, y0 = Math.min(0.5, H * 0.04)
  k.box(P.black, L * 0.985, Math.min(1.4, H * 0.12), D * 0.985, 0, y0, 0, 0.2); k.slab(body, corner(L, D, Math.min(0.5, D * 0.06), true), y0 + Math.min(1, H * 0.09), H, { top: Math.min(0.5, D * 0.05) })
  // Entlüftungsnippel an einer Ecke
  k.cyl(body, Math.min(0.7, D * 0.08), 0.008, L * 0.42, H, -D * 0.38); mark(p, H, { on: body, bold: true, max: 2.6 }); legs(p, p.T, y0 + 0.3, { shape: 'flat', fill: 0.62 }); leads(p, { y: H * 0.2 })
}

export function psu(p: Part): void {
  const { L, D, H, k } = p, big = L * D > 600, body = big ? paint(0x1c1d20) : P.epoxy, y0 = Math.min(0.5, H * 0.05)
  k.slab(body, corner(L, D, Math.min(1, Math.min(L, D) * 0.05)), y0, H, { top: 0.4 })
  if (big) { const w = Math.min(L, D) * 0.6, l = Math.max(L, D) * 0.74, q = L >= D; k.slab(paint(0xe8e8e4, 'matt'), corner(q ? l : w, q ? w : l, 0.6, true), H - 0.002, H + 0.006); mark(p, H + 0.006, { l: (q ? l : w) * 0.86, w: (q ? w : l) * 0.62, on: P.white, bold: true, max: 5 }) } else { mark(p, H, { l: L * 0.8, w: D * 0.72 }); if (Math.min(L, D) < 8) { const v = facing(p, L >= D ? 270 : 0); v.k.textFront({ lines: marking(p.f.value, v.L * 0.8, H * 0.5), l: v.L * 0.8, w: H * 0.5, y: H * 0.54, z: v.D / 2 }) } }
  legs(p, p.T, y0 + 0.3); leads(p, { y: H * 0.25 })
}

export function transformer(p: Part): void {
  const { L, D, H } = p, e = edges(p.pins), quer = e.x1 - e.x0 >= e.z1 - e.z0
  if (/EI\d|VPP|VA\b|\dVA|BREVE|HAHN|MYRRA|ZEMING|CHK|TEZ/.test(p.name) && H > 14 || H > 24) {
    // vergossener Netztrafo
    const { k } = p, y0 = 0.6; k.slab(paint(0x20304e), corner(L, D, 1), y0, H, { top: 0.8 }); const q = L >= D, l = Math.max(L, D) * 0.7, w = Math.min(L, D) * 0.5; k.slab(paint(0xe8e8e4, 'matt'), corner(q ? l : w, q ? w : l, 0.8, true), H - 0.002, H + 0.006); mark(p, H + 0.006, { l: (q ? l : w) * 0.86, w: (q ? w : l) * 0.62, on: P.white, bold: true, max: 5 }); legs(p, p.T, 0.9); return
  }
  // Schaltnetzteil-Übertrager: Kern quer über dem Wickelkörper
  coil(facing(p, quer ? 270 : 0), 0.3, H); legs(p, p.T, 1)
}

/** 7-Segment-Anzeige: Segmente leuchten nicht, sie sind hell in der dunklen Front zu sehen */
export function seg7(p: Part): void {
  const { L, D, H, k } = p, long = Math.max(L, D), short = Math.min(L, D), R = long / short
  if (/HDSP-?48\d\d|BARGRAPH|LTA-?1000/.test(p.name)) return bargraph(p)
  k.box(P.white, L, H - 0.3, D, 0, 0, 0, 0.2); k.slab(paint(0x1b1c1f), corner(L - 0.3, D - 0.3, 0.2), H - 0.35, H)
  // Eine Stelle steht längs der langen Seite; mehrere Stellen stehen quer nebeneinander. Bis 11 Anschlüsse ist es eine einzelne Stelle.
  const single = R < 1.15 || p.pins.length <= 11 && R >= 1.38 && R < 2.3, n = single ? 1 : clamp(Math.round(R / 0.66), 2, 8), upright = single ? D >= L * 0.99 : L >= D, W = single ? short : long, B = single ? long : short
  const s = p.flip ? -1 : 1, g = k.at(0, H, 0, upright ? 0 : -90 * s), c = paint(ledColor(p) ?? 0xd9d6cf), h = Math.min(B * 0.7, W / n * 1.2), w = h * 0.56, t = h * 0.11
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * W / n - t * 0.5, lean = (z: number) => -z * 0.12
    // Segment: Balken mit spitzen Enden, Ziffer leicht geneigt; auf der Unterseite an der x-Achse gespiegelt
    const bar = (cx: number, cz: number, l: number, up: boolean) => {
      const a = l / 2, b = t / 2, e: Vec2[] = [{ x: -a, y: 0 }, { x: b - a, y: -b }, { x: a - b, y: -b }, { x: a, y: 0 }, { x: a - b, y: b }, { x: b - a, y: b }]
      g.slab(c, e.map(q => { const u = up ? q.y : q.x, v = cz + (up ? q.x : q.y); return { x: x + cx + u + lean(v), y: v * s } }), -0.002, 0.004)
    }
    for (const z of [t / 2 - h / 2, 0, h / 2 - t / 2]) bar(0, z, w - t * 1.1, false)
    for (const a of [-1, 1]) for (const b of [-1, 1]) bar(a * (w - t) / 2, b * (h / 4 - t * 0.1), h / 2 - t * 0.7, true)
    g.cyl(c, t * 0.55, 0.006, x + w / 2 + t * 0.8 + lean(h / 2), -0.002, (h / 2 - t / 2) * s, 0, 14)
  }
  legs(p, p.T, 0.5, { d: 0.5 }); leads(p, { form: 'flat', y: 0.2 })
}
/** Balkenanzeige mit zehn Feldern */
function bargraph(p: Part) {
  const { L, D, H, k } = p, q = L > D, c = paint(ledColor(p) ?? 0xc9352a), n = 10, l = q ? L : D
  k.box(P.white, L, H - 0.3, D, 0, 0, 0, 0.15); k.box(P.black, L * 0.98, 0.32, D * 0.98, 0, H - 0.32)
  for (let i = 0; i < n; i++) { const a = (i - (n - 1) / 2) * l / n; k.box(c, q ? l / n * 0.6 : L * 0.6, 0.008, q ? D * 0.6 : l / n * 0.6, q ? a : 0, H - 0.005, q ? 0 : a) }
  legs(p, p.T, 0.5, { d: 0.5 }); leads(p, { form: 'flat', y: 0.2 })
}

export function display(p: Part): void {
  const { L, D, H, k, name } = p, e = edges(p.pins), row = e.z1 - e.z0 < 3 || e.x1 - e.x0 < 3, lcd = /LCD|1602|2004|0?16N|DOGS|DOGX|EDIP|T123|NHD|HY16|WC16|RC16|LM16|AG12|HD44780/.test(name) && !/OLED|TFT/.test(name)
  if (/HDSM|HDSP|HLCP|BARGRAPH/.test(name)) return bargraph(p)
  // Modul: Trägerplatine auf Stiften, darauf das Glas; die Stiftreihe liegt am Rand und bleibt frei
  const b = row && p.pins.some(q => q.hole) ? Math.min(2.5, H * 0.4) : 0.3, pcb = lcd ? P.pcb : P.pcbBlue, off = row ? { x: Math.abs(e.x1 - e.x0) < 3 ? -Math.sign((e.x0 + e.x1) / 2) * 1.6 : 0, z: Math.abs(e.z1 - e.z0) < 3 ? -Math.sign((e.z0 + e.z1) / 2) * 1.6 : 0 } : { x: 0, z: 0 }, W = L - 2 * Math.abs(off.x) - (lcd ? L * 0.08 : 0.6), B = D - 2 * Math.abs(off.z) - (lcd ? D * 0.24 : 0.6), t = Math.min(1.6, (H - b) * 0.5)
  k.box(pcb, L, t, D, 0, b, 0, 0.02)
  if (lcd) { k.box(P.black, W, H - b - t, B, off.x, b + t, off.z, 0.4); k.box(paint(/BLUE|BLAU/.test(name) ? 0x1c3fa8 : 0x9db53a, 'gloss'), W * 0.9, 0.02, B * 0.66, off.x, H - 0.012, off.z) }
  else { k.box(paint(0x0c0d12, 'gloss'), W, H - b - t, B, off.x, b + t, off.z, 0.1); k.box(paint(0x16182a, 'gloss'), W * 0.9, 0.01, B * 0.68, off.x, H - 0.004, off.z - B * 0.06 * (p.flip ? -1 : 1)) }
  if (b > 0.5) for (const q of p.pins) if (q.hole) k.box(P.black, Math.min(2.5, 2.5), b, 2.5, q.hole.x, 0, q.hole.z, 0.15)
  legs(p, p.T, b + t + 0.5, { shape: 'square', k: P.gold })
}

/** Elektronenröhre: Glaskolben auf Sockelstiften */
export function tube(p: Part): void {
  const { L, D, H, k } = p, r = Math.min(L, D) / 2, n = 8, y0 = 1.2
  k.cyl(P.white, r, y0 + 1.5, 0, 0, 0, 0.3); k.turn(P.glass, [[r * 0.92, y0 + 1.4], [r * 0.92, H - r * 0.9], ...Array.from({ length: n }, (_, i): [number, number] => [r * 0.92 * Math.cos((i + 1) / n * Math.PI / 2), H - r * 0.9 + r * 0.78 * Math.sin((i + 1) / n * Math.PI / 2)])], 0, 0, 0, 36); k.cyl(P.glass, r * 0.16, r * 0.14, 0, H - r * 0.14, 0)
  k.box(P.nickel, r * 0.8, (H - y0) * 0.5, r * 0.55, 0, y0 + 4, 0, 0.6); for (const y of [y0 + 3.6, y0 + 4 + (H - y0) * 0.5]) k.cyl(paint(0xd9d4c8, 'glass'), r * 0.8, 0.5, 0, y, 0); k.cyl(paint(0x9fa3a6, 'gloss'), r * 0.6, 0.3, 0, H - r * 0.75, 0); legs(p, p.T, 0.5)
}

/** Vergossener oder unbekannter Block */
export function block(p: Part): void {
  const { L, D, H, k } = p, body = P.black, y0 = Math.min(0.5, H * 0.06)
  k.slab(body, corner(L, D, Math.min(0.6, Math.min(L, D) * 0.06)), y0, H, { top: Math.min(0.3, H * 0.08) }); mark(p, H, { on: body }); legs(p, p.T, y0 + 0.3); leads(p, { form: 'flat', y: 0.15 })
}

// ---------- Schallgeber ----------

export function buzzer(p: Part): void {
  const { L, D, H, k, pk } = p, s = Math.min(L, D)
  if (pk.style === 'box') { k.box(P.black, L, H - 0.05, D, 0, 0.05, 0, Math.min(0.5, s * 0.06)); k.cyl(P.hole, Math.min(1.2, s * 0.13), 0.01, L * 0.22, H - 0.004, -D * 0.18); leads(p, { form: 'flat', y: 0.2, t: 0.2 }); legs(p, p.T, 0.4); mark(p, H, { l: L * 0.5, w: D * 0.3, x: -L * 0.12, z: D * 0.24 }); return }
  const r = s / 2, plus = plusPin(p), a = plus ? Math.atan2(plus.z, plus.x) : 0
  k.turn(P.black, [[0, 0.1], [r, 0.1], [r, H - 0.5], [r - 0.4, H - 0.05], [r * 0.62, H - 0.05], [r * 0.6, H], [0, H]], 0, 0, 0, 52); k.cyl(P.hole, clamp(r * 0.2, 0.5, 2.2), 0.01, 0, H - 0.004, 0)
  // Pluszeichen auf der Seite des Pluspols
  if (r >= 3) k.text({ lines: ['+'], l: r * 0.5, w: r * 0.5, x: Math.cos(a) * r * 0.8, y: H - 0.05, z: Math.sin(a) * r * 0.8, bold: true, max: r * 0.45 })
  leads(p, { form: 'flat', y: 0.2, t: 0.2 }); legs(p, p.T, 0.4, { fill: 0.65 })
}

