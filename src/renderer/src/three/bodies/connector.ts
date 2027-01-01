// Steckverbinder: Buchsen mit Blechgehäuse, Wannen, Klemmen, Leisten. Vorderseite (Steckseite) liegt in der Ansicht immer bei +z.
import type { Vec2 } from '@core/model'
import { arc, circle, corner, P, paint, rect, type Kit, type Paint, type V3 } from './kit'
import { clamp, edges, facing, isPin1, joint, leads, leg, legs, mark, mean, median, openSide, pegs, rowsAlongX, sideOf, type Part, type Pin, type View } from './part'

/** Ansicht eines stehenden Steckers: Steckseite nach oben, die „Unterseite" der liegenden Bauform zeigt nach +z */
const upright = (v: View): View => ({ ...v, k: v.k.at(0, v.H / 2, v.D / 2).tilt(-90), H: v.D, D: v.H })
/** Signalkontakte: Haltelaschen und Masseflächen sind deutlich größer */
function signals(v: View): { sig: Pin[]; lug: Pin[] } {
  const a = median(v.pins.map(q => q.l * q.w)), big = (q: Pin) => q.l * q.w > a * 1.75 || !!q.hole && Math.abs(q.hole.l - q.hole.w) > 0.3
  const sig = v.pins.filter(q => !big(q)); return sig.length >= 2 ? { sig, lug: v.pins.filter(big) } : { sig: v.pins, lug: [] }
}
const box = (w: number, h: number, y = 0, r = 0, x = 0): Vec2[] => r > 0 ? corner(w, h, r, true, x, y + h / 2) : rect(w, h, x, y + h / 2)
/** Hohle Blechhülse mit Rückwand: Umriss in der Vorderansicht, Wandstärke t */
function shell(k: Kit, k0: Paint, outer: Vec2[], inner: Vec2[], z0: number, z1: number, back: Paint = P.black, depth = 1e9) {
  k.front(k0, outer, z0, z1, { holes: [inner] }); const d = Math.min(depth, z1 - z0 - 0.3); k.front(back, inner, z0, z1 - d)
}
/** Blechlaschen und Stifte des Gehäuses */
const shellLegs = (v: View, T: number, k: Paint = P.steel) => legs(v, T, 0.4, { k })

// ---------- USB ----------

export function usb(p: Part): void {
  const n = p.name, flat = !!p.pk.flat, v = flat ? facing(p, openSide(p)) : upright(facing(p, p.L >= p.D ? 270 : 0)), { k, L, D, H } = v
  const named = /MICRO/.test(n) ? 'micro' : /MINI|UX60/.test(n) ? 'mini' : /USB3?[-_ ]?C(?![A-Z0-9])|USB[-_ ]?(?:3\.\d|4)?[-_ ]?TYPE-?C|TYPE-?C|USBC|USB_C/.test(n) ? 'C' : /USB[-_ ]?(?:2\.0|3\.\d|3)?[-_ ]?A(?![A-Z0-9])|USB3?_A|A-TYPE|TYPE-?A/.test(n) ? 'A' : /USB3?[-_ ]?B(?![A-Z])|TYPE-?B/.test(n) ? 'B'
: ''
  // Kürzel wie „…-A" stehen auch in Bestellnummern von USB-C-Buchsen: der Name zählt nur, wenn die Höhe dazu passt
  const type = named === 'A' && H < 5.5 || named === 'B' && H < 8 || named === 'mini' && H > 5 || !named ? (L > 11 && H > 5.5 ? (H > 8.5 && H < 13 ? 'B' : 'A') : H < 2.95 ? 'micro' : H > 3.7 && L < 8.5 ? 'mini' : 'C') : named
  const zb = -D / 2, zf = D / 2, w = 0.28
  if (type === 'C') {
    const r = Math.min(H / 2 - 0.02, 1.6)
    if (/PLUG/.test(n)) { shell(k, P.steel, box(L * 0.94, H * 0.8, H * 0.1, H * 0.4), box(L * 0.94 - 2 * w, H * 0.8 - 2 * w, H * 0.1 + w, H * 0.4 - w), zb, zf); k.box(P.black, L, H, D * 0.3, 0, 0, zb + D * 0.15) }
    else {
      shell(k, P.steel, box(L, H, 0, r), box(L - 2 * w, H - 2 * w, w, r - w), zb, zf, P.black, D * 0.85)
      // Zunge mit Kontakten auf beiden Seiten
      k.box(P.black, L - 2.5, 0.7, D * 0.72, 0, H / 2 - 0.35, zb + D * 0.36 + 0.3, 0.1); for (let i = 0; i < 12; i++) for (const y of [0.35, -0.36]) k.box(P.gold, 0.25, 0.012, D * 0.4, (i - 5.5) * 0.5 * (L - 2.8) / 6.2, H / 2 + y, zb + D * 0.5)
      for (const s of [-1, 1]) k.box(P.darkGrey, 1.3, 0.008, 0.35, s * L * 0.2, H - 0.005, zf - D * 0.32)
    }
  } else if (type === 'micro' || type === 'mini') {
    const a = L * 0.93, prof = type === 'micro' ? corner(a, H - 0.12, [0.9, 0.9, 0.4, 0.4], false, 0, H / 2) : [{ x: -a / 2, y: H }, { x: -a / 2, y: H * 0.46 }, { x: -a / 2 + 0.55, y: H * 0.3 }, { x: -a / 2 + 0.55, y: 0.05 }, { x: a / 2 - 0.55, y: 0.05 }, { x: a / 2 - 0.55, y: H * 0.3 }, { x: a / 2, y: H * 0.46 }, { x: a / 2, y: H }]
    const c = { x: 0, y: H / 2 }, inn = prof.map(q => ({ x: q.x - Math.sign(q.x) * w * 1.15, y: c.y + (q.y - c.y) * (1 - 2 * w / H) }))
    shell(k, P.steel, prof, inn, zb, zf, P.black, D * 0.8)
    k.box(P.black, a * (type === 'micro' ? 0.52 : 0.5), H * 0.2, D * 0.65, 0, H * (type === 'micro' ? 0.5 : 0.42), zb + D * 0.33, 0.05); for (let i = 0; i < 5; i++) k.box(P.gold, 0.28, 0.015, D * 0.42, (i - 2) * (type === 'micro' ? 0.65 : 0.8), H * (type === 'micro' ? 0.5 : 0.42) - 0.01, zb + D * 0.42)
    // ausgestellte Lippen an der Öffnung
    k.box(P.steel, L, w * 0.7, 0.5, 0, H - w * 0.7, zf - 0.25, 0.02); for (const s of [-1, 1]) { k.box(P.steel, (L - a) / 2 + w, H * 0.4, 0.4, s * (L / 2 - ((L - a) / 2 + w) / 2), H * 0.45, zf - 0.2, 0.02); k.box(P.darkGrey, 0.9, 0.008, D * 0.22, s * a * 0.24, H - 0.004, zb + D * 0.45) }
  } else if (type === 'A') {
    const dual = flat && H > 12, h = dual ? (H - 0.4) / 2 : H, ss = /3\.\d|USB3|USB_3|SS\b|SUPERSPEED/.test(n), a = L - 0.9
    for (let i = 0; i < (dual ? 2 : 1); i++) {
      const y = i * (h + 0.4), g = k.at(0, y, 0)
      shell(g, P.steel, box(a, h - 0.35, 0.15, 0.5), box(a - 2 * w, h - 0.35 - 2 * w, 0.15 + w, 0.3), zb, zf, P.black, D * 0.86)
      const ty = h * 0.55; g.box(ss ? paint(0x1f55c8) : P.white, a - 2.4, 1.8, D * 0.78, 0, ty, zb + D * 0.39, 0.15); for (let j = 0; j < 4; j++) g.box(P.gold, 1.05, 0.03, D * 0.5, [-3.5, -1, 1, 3.5][j], ty - 0.02, zb + D * 0.5)
      // Lippen und Federzungen
      g.box(P.steel, L, 0.3, 0.5, 0, h - 0.3, zf - 0.25, 0.03); for (const s of [-1, 1]) g.box(P.steel, 0.3, h * 0.8, 0.5, s * (L / 2 - 0.15), h * 0.1, zf - 0.25, 0.03)
      if (i === (dual ? 1 : 0)) for (const s of [-1, 1]) spring(g.at(s * a * 0.24, h - 0.2, zf - D * 0.36), 2.4, 4.6)
    }
    if (dual) k.box(P.steel, L * 0.98, H, D * 0.3, 0, 0, zb + D * 0.15, 0.1)
  } else {
    // Typ B: quadratische Öffnung mit abgeschrägten Oberkanten, Mittelsteg mit vier Kontakten
    const o = corner(8.5, 7.9, [0.2, 0.2, 1.7, 1.7], false, 0, H * 0.5)
    k.front(P.steel, box(L, H, 0, 0.4), zb, zf - 0.6, { top: 0.1 }); k.front(P.black, box(L * 0.97, H * 0.97, H * 0.015, 0.5), zf - 0.7, zf, { holes: [o] }); k.front(P.hole, o, zf - 0.7, zf - 0.58)
    k.box(P.black, 5.6, 3.2, 0.7, 0, H * 0.5 - 1.6, zf - 0.35, 0.1); for (const s of [-1, 1]) for (const y of [-1, 1]) k.box(P.gold, 1, 0.03, 0.6, s * 1.25, H * 0.5 + y * 1.6 - 0.015, zf - 0.33)
    for (const s of [-1, 1]) spring(k.at(s * L * 0.22, H, 0), 2, 4)
  }
  if (flat) { const { sig } = signals(v); leads(v, { form: 'flat', y: 0.18, t: 0.18, only: q => !q.hole && (sig.includes(q) || q.z < 0), k: P.tin }); tabs(v, q => !sig.includes(q)); shellLegs(v, p.T); pegs(v, p.T); if (type === 'A' || type === 'B') legs(v, p.T, 1.2, { only: q => sig.includes(q) }) }
  else { const b = facing(p, p.L >= p.D ? 270 : 0); leads(b, { form: 'flat', y: 0.15 }); shellLegs(b, p.T); pegs(b, p.T) }
}
/** Federzunge im Blech: U-förmiger Schlitz, k auf Höhe der Blechoberseite, Zunge läuft nach vorn */
function spring(k: Kit, w: number, l: number) {
  k.box(P.darkGrey, w, 0.008, 0.18, 0, -0.002, l / 2); for (const s of [-1, 1]) k.box(P.darkGrey, 0.18, 0.008, l, s * w / 2, -0.002, 0)
}
/** Haltelaschen auf SMD-Flächen: flaches Blech vom Gehäuse auf das Pad */
function tabs(v: View, only: (q: Pin) => boolean, k: Paint = P.steel) {
  for (const q of v.pins) if (!q.hole && only(q)) {
    const s = sideOf(q, v.L, v.D), out = Math.max(s.out - 0.15, 0.2), inn = Math.min(s.edge - 0.3, out - 0.3); if (s.out < s.edge + 0.12) continue
    const c = v.k.at(s.x((out + inn) / 2), 0, s.z((out + inn) / 2), s.deg); c.box(k, out - inn, 0.2, s.width * 0.8, 0, 0, 0, 0.03)
  }
}

// ---------- Bild, Daten, Netzwerk ----------

export function hdmi(p: Part): void {
  const { pk, name } = p, v = facing(p, openSide(p)), { k, L, D, H } = v, zb = -D / 2, zf = D / 2
  if (/DVI/.test(pk.label)) {
    const f = zf - 6; k.box(P.white, L, H * 0.96, f - zb, 0, 0, (f + zb) / 2, 0.3); k.box(P.steel, L, H, 0.8, 0, 0, f, 0.05)
    const w = L - 12, o = corner(w, H * 0.86, [2.4, 2.4, 0.6, 0.6], false, 0, H * 0.5); k.front(P.steel, o, f, zf, { holes: [corner(w - 0.8, H * 0.86 - 0.8, [2, 2, 0.4, 0.4], false, 0, H * 0.5)] }); k.front(P.white, corner(w - 1, H * 0.7, 0.5, false, 0, H * 0.5), f, zf - 0.6)
    for (let r = 0; r < 3; r++) for (let i = 0; i < 8; i++) k.box(P.hole, 1, 0.9, 0.02, -w * 0.34 + i * 1.9 - 1, H * 0.5 + (r - 1) * 1.9 - 0.45, zf - 0.6)
    k.box(P.hole, 4.6, 0.5, 0.02, w * 0.34, H * 0.5 - 0.25, zf - 0.6); k.box(P.hole, 0.5, 4.4, 0.02, w * 0.34, H * 0.5 - 2.2, zf - 0.6)
    for (const s of [-1, 1]) k.at(s * (L / 2 - 2.8), H * 0.5, f).lie('z').slab(P.nickel, circle(2.4, 6), 0, 5); legs(v, p.T, 1.5); return
  }
  const dp = /DisplayPort/.test(pk.label), w = 0.3
  if (/VERTICALRIGHTANGLE/.test(name)) { k.box(P.steel, L, H, D, 0, 0, 0, 0.3); k.box(P.hole, L * 0.62, H * 0.84, 0.02, 0, H * 0.08, zf - 0.006); k.box(P.black, L * 0.16, H * 0.7, 0.03, 0, H * 0.15, zf - 0.006); shellLegs(v, p.T); leads(v); return }
  const c = H * 0.36, cx = L * (H < 3.3 ? 0.1 : 0.12), y0 = 0.06
  // Trapez: unten schmaler; DisplayPort hat nur eine schräge Ecke
  const prof = (i: number): Vec2[] => { const X = L / 2 - i - 0.1, t = H - i, b = y0 + i, q = i * 0.45; return dp ? [{ x: -X, y: t }, { x: -X, y: b }, { x: X - cx + q, y: b }, { x: X, y: b + c - q }, { x: X, y: t }] : [{ x: -X, y: t }, { x: -X, y: b + c - q }, { x: -X + cx - q, y: b + c * 0.45 }, { x: -X + cx, y: b }, { x: X - cx, y: b }, { x: X - cx + q, y: b + c * 0.45 }, { x: X, y: b + c - q }, { x: X, y: t }] }
  shell(k, P.steel, prof(0), prof(w), zb, zf, P.black, D * 0.82)
  k.box(P.black, L * 0.68, H * 0.24, D * 0.7, 0, H * 0.5, zb + D * 0.35, 0.05); const n = 10; for (let i = 0; i < n; i++) k.box(P.gold, L * 0.028, 0.015, D * 0.45, (i - (n - 1) / 2) * L * 0.065, H * 0.5 - 0.012, zb + D * 0.45)
  k.box(P.steel, L, 0.25, 0.45, 0, H - 0.25, zf - 0.22, 0.02); for (const s of [-1, 1]) if (H > 4) spring(k.at(s * L * 0.22, H, zf - D * 0.34), L * 0.15, D * 0.3); else k.box(P.darkGrey, L * 0.13, 0.008, D * 0.2, s * L * 0.22, H - 0.004, zf - D * 0.3)
  const { sig } = signals(v); leads(v, { form: 'flat', y: 0.2, t: 0.16, only: q => sig.includes(q) }); tabs(v, q => !sig.includes(q)); shellLegs(v, p.T); pegs(v, p.T)
}

export function dsub(p: Part): void {
  const { pk, name } = p, flat = !!pk.flat, v = flat ? facing(p, openSide(p)) : upright(facing(p, p.L >= p.D ? 270 : 0)), { k, L, D, H } = v, zf = D / 2, zb = -D / 2
  const reach = 6, f = zf - reach, w = L - 14, hh = 8.4, y = H / 2, n = p.pins.filter(q => q.hole && q.hole.l < 1.6).length, male = /MALE|PINS|PLUG|STIFT|MÄNN/.test(name) && !/FEMALE|FEMELLE|SOCKET|BUCHSE/.test(name), hd = /HD|VGA/.test(name) || /DSUB-(?:15|26|44|62)-HD/.test(name)
  const prof = (i: number): Vec2[] => { const X = w / 2 - i, Y = hh / 2 - i, d = 1.45; return corner(1, 1, 0).map(() => ({ x: 0, y: 0 })).slice(4).concat([{ x: -X + d, y: y - Y }, { x: X - d, y: y - Y }, { x: X, y: y + Y }, { x: -X, y: y + Y }]) }
  k.box(P.steel, L, H, 0.8, 0, 0, f - 0.4, 0.08); k.front(P.steel, prof(0), f, zf, { holes: [prof(0.4)] }); k.front(paint(0x1b2f63), prof(0.42), f, male ? f + 0.6 : zf - 0.35)
  // Kontakte in zwei (HD: drei) Reihen
  const rows = hd ? 3 : 2, per = hd ? Math.ceil(n / 3) : Math.ceil(n / 2), pitch = hd ? 2.29 : 2.77, dy = hd ? 1.98 : 2.84
  for (let r = 0; r < rows; r++) for (let i = 0; i < per - (!hd && r ? 1 : 0); i++) { const x = (i - (per - (!hd && r ? 1 : 0) - 1) / 2) * pitch + (hd && r === 1 ? 0.6 : 0), g = k.at(x, y + ((rows - 1) / 2 - r) * dy, male ? f + 0.5 : zf - 0.36).lie('z'); if (male) g.cyl(P.gold, 0.5, 4.8, 0, 0, 0, 0.3, 8); else { g.cyl(P.gold, 0.75, 0.02, 0, 0, 0, 0, 10); g.cyl(P.hole, 0.5, 0.03, 0, 0, 0, 0, 8) } }
  for (const s of [-1, 1]) { k.at(s * (L / 2 - 2.95), y, f).lie('z').slab(P.nickel, circle(2.7, 6), 0, 4.6, { top: 0.3 }); k.at(s * (L / 2 - 2.95), y, f + 4.6).lie('z').cyl(P.hole, 1.3, 0.02, 0, -0.004, 0) }
  const housed = /HOUSED/.test(name) || !flat || p.pins.every(q => Math.abs(q.z) < p.D / 2), bz = flat ? (housed ? zb : Math.max(zb, f - 5)) : zb
  k.box(P.black, w + 3, H - 1, f - 0.8 - bz, 0, flat ? 0.1 : 0.5, (f - 0.8 + bz) / 2, 0.3)
  if (flat) { for (const s of [-1, 1]) k.box(P.steel, 5, 0.8, Math.min(9, f - bz), s * (L / 2 - 2.9), 0, f - Math.min(9, f - bz) / 2, 0.05); for (const q of v.pins) if (q.hole) { if (!housed && q.hole.z < bz) { const yy = 3.4 + (bz - q.hole.z) * 0.5; k.wire(P.tin, [[q.hole.x, yy, bz + 0.1], [q.hole.x, yy, q.hole.z], [q.hole.x, -p.T - 1.2, q.hole.z]] as V3[], 0.3, 0.6, 6); joint(v, q, p.T, 0.3) } else leg(v, q, p.T, 1, {}) } } else legs(p, p.T, 0.6)
}

export function rj45(p: Part): void {
  const { pk, name, f } = p, v = pk.flat ? facing(p, openSide(p)) : upright(facing(p, p.L >= p.D ? 270 : 0)), { k, L, D, H } = v, zb = -D / 2, zf = D / 2, wide = !/RJ-Buchse/.test(pk.label)
  const metal = wide && (p.pins.length > 9 || /SHIELD|MAGJACK|HR911|LPJ|JK0|RJHSE|BEL_/.test(name)) && !/UNSHIELD/.test(name), up = /TAB_?UP/.test(name), body = metal ? paint(0xaeb2b6, 'brushed') : /WHITE|WEISS/.test(name) ? P.cream : P.black
  // Öffnung: Steckerkörper, darunter (Rastnase unten) zwei Stufen für die Nase
  const pw = Math.min(wide ? 11.9 : /4P|RJ-?(?:9|10|22)/.test(name) ? 7.9 : 9.9, L * 0.8), ph = Math.min(6.9, H * 0.54), n1 = pw * 0.52, n2 = pw * 0.33, h1 = Math.min(1.5, H * 0.11), base = Math.max(0.7, (H - ph - 2 * h1) * 0.42)
  const o: Vec2[] = [{ x: -n2 / 2, y: base }, { x: n2 / 2, y: base }, { x: n2 / 2, y: base + h1 }, { x: n1 / 2, y: base + h1 }, { x: n1 / 2, y: base + 2 * h1 }, { x: pw / 2, y: base + 2 * h1 }, { x: pw / 2, y: base + 2 * h1 + ph }, { x: -pw / 2, y: base + 2 * h1 + ph }, { x: -pw / 2, y: base + 2 * h1 }, { x: -n1 / 2, y: base + 2 * h1 }, { x: -n1 / 2, y: base + h1 }, { x: -n2 / 2, y: base + h1 }].map(q => up ? { x: q.x, y: H - q.y } : q)
  const deep = Math.min(D * 0.62, 11)
  if (metal) {
    // Blechgehäuse mit Falz, Federzungen und Kunststoffeinsatz
    k.front(body, box(L, H, 0, 0.35), zb, zf - deep, { top: 0 }); k.front(body, box(L, H, 0, 0.35), zf - deep - 0.01, zf, { holes: [box(L - 0.7, H - 0.7, 0.35, 0.2)] }); k.front(P.black, box(L - 0.72, H - 0.72, 0.36), zf - deep, zf - 0.35, { holes: [o] })
    for (const s of [-1, 1]) { k.at(s * L * 0.24, H, zf - D * 0.2).box(P.steel, L * 0.14, 0.12, Math.min(4.5, D * 0.26), 0, -0.02, 0, 0.05); k.box(P.steel, 0.12, H * 0.24, Math.min(4.5, D * 0.26), s * (L / 2 - 0.05), H * 0.42, zf - D * 0.2, 0.05) }
    k.box(P.darkGrey, L * 0.96, 0.006, 0.12, 0, H - 0.003, zb + D * 0.34); for (const s of [-1, 1]) { k.box(P.darkGrey, 0.12, 0.006, D * 0.3, s * L * 0.33, H - 0.003, zb + D * 0.17); k.box(P.darkGrey, 0.006, H * 0.5, 0.12, s * (L / 2 - 0.002), H * 0.3, zb + D * 0.34) }
  } else k.front(body, box(L, H, 0, 0.3), zf - deep, zf, { holes: [o], top: 0.1 }), k.front(body, box(L, H, 0, 0.3), zb, zf - deep + 0.01, { bottom: 0.1 })
  k.front(P.hole, o, zf - deep - 0.01, zf - deep + 0.05)
  const c = wide ? 8 : /4C|4P4C/.test(name) ? 4 : 6, yc = up ? base + ph * 0.0 + (H - base * 2 - ph) * 0.0 + H - (base + 2 * h1 + ph) + 0.9 : base + 2 * h1 + ph - 0.9
  for (let i = 0; i < c; i++) k.at((i - (c - 1) / 2) * 1.02, yc, zf - deep * 0.55).tilt(up ? -16 : 16).box(P.gold, 0.35, 0.3, deep * 0.75, 0, 0, 0, 0.04)
  // Leuchtanzeigen links und rechts der Rastnase gegenüber
  if (wide && (p.pins.length >= 12 || /LED/.test(name + f.value))) for (const [s, col] of [[-1, 0x35c24a], [1, 0xe8a21c]] as const) k.box(paint(col, 'gloss'), Math.min(2.7, L * 0.17), Math.min(1.6, H * 0.12), 0.4, s * (L / 2 - Math.min(2.7, L * 0.17) / 2 - 0.9), up ? 0.7 : H - 0.7 - Math.min(1.6, H * 0.12), zf - 0.36, 0.05)
  const b = pk.flat ? v : facing(p, p.L >= p.D ? 270 : 0); legs(b, p.T, 0.6, { fill: 0.55 }); leads(b, { form: 'flat', y: 0.2 }); pegs(b, p.T, body === P.cream ? P.cream : P.black, 3.6)
}

/** Schlitz für Speicherkarte: schwarzer Boden, Blechdeckel mit Fenstern */
export function sdcard(p: Part): void {
  const v = facing(p, openSide(p)), { k, L, D, H } = v, zf = D / 2, zb = -D / 2, t = 0.15, small = L < 20
  k.box(P.black, L - 0.3, H * 0.34, D - 0.4, 0, 0.02, -0.1, 0.03); k.box(P.black, L - 0.3, H - t, D * 0.16, 0, 0.02, zb + D * 0.09, 0.03)
  for (const s of [-1, 1]) { k.box(P.steel, t, H - 0.05, D * 0.94, s * (L / 2 - t / 2), 0.05, -D * 0.02, 0.02); k.box(P.black, L * 0.05, H - t, D * 0.9, s * (L / 2 - t - L * 0.025), 0.02, 0, 0.02) }
  const win = small ? [rect(L * 0.2, D * 0.1, -L * 0.24, D * 0.08), rect(L * 0.2, D * 0.1, L * 0.14, D * 0.08)] : [rect(L * 0.14, D * 0.12, -L * 0.28, 0), rect(L * 0.14, D * 0.12, 0, 0), rect(L * 0.14, D * 0.12, L * 0.28, 0)], c = Math.min(1.6, L * 0.12)
  k.slab(P.steel, [{ x: -L / 2, y: zb }, { x: L / 2, y: zb }, { x: L / 2, y: zf - D * 0.03 }, { x: L * 0.3, y: zf - D * 0.03 }, { x: L * 0.3 - c, y: zf - D * 0.12 }, { x: -L * 0.3 + c, y: zf - D * 0.12 }, { x: -L * 0.3, y: zf - D * 0.03 }, { x: -L / 2, y: zf - D * 0.03 }], H - t, H, { holes: win, top: 0.03 })
  k.box(P.black, L - 0.3, H * 0.34, 0.25, 0, 0.02, zf - 0.13, 0.02)
  const { sig } = signals(v); leads(v, { form: 'flat', y: 0.15, t: 0.15, only: q => sig.includes(q) }); tabs(v, q => !sig.includes(q)); shellLegs(v, p.T); pegs(v, p.T)
}

/** SATA, SAS: Kunststoffwanne mit L-förmiger Zunge */
function sata(p: Part) {
  const v = facing(p, openSide(p)), { k, L, D, H } = v, zf = D / 2, n = L > 28 ? 2 : 1, w = 0.9
  k.front(P.black, rect(L, H, 0, H / 2), -D / 2, zf, { holes: [rect(L - 2 * w - (L > 28 ? 6 : 0), H - 2 * w, 0, H / 2)], top: 0.1 }); k.box(P.black, L - 1, H - 0.4, D * 0.35, 0, 0.2, -D * 0.32)
  for (const [x, l] of n === 2 ? [[-L * 0.2, L * 0.34], [L * 0.19, L * 0.24]] : [[0, L * 0.62]]) { k.box(P.black, l, 1.1, D * 0.75, x, H * 0.5, 0); k.box(P.black, 1.1, H * 0.26, D * 0.75, x + l / 2 - 0.55, H * 0.32, 0); for (let i = 0; i < Math.round(l / 1.27) - 1; i++) k.box(P.gold, 0.7, 0.02, D * 0.6, x - l / 2 + 1 + i * 1.27, H * 0.5 + 1.1, 0.4) }
  leads(v, { form: 'flat', y: 0.3 }); legs(v, p.T, 0.8); pegs(v, p.T)
}

// ---------- Rundstecker ----------

export function jack(p: Part): void {
  const v = facing(p, openSide(p)), { k, L, D, H } = v, zf = D / 2, zb = -D / 2, R = Math.min(L, H) * 0.36, y = H - Math.min(H * 0.42, L * 0.5), fl = Math.min(3.4, D * 0.26)
  // quadratischer Kragen vorn, dahinter ein halbrunder Körper
  const back = (h: number, w: number): Vec2[] => [{ x: -w / 2, y: 0 }, { x: w / 2, y: 0 }, ...arc(w / 2, 0, 180, 14, 0, Math.max(0.2, h - w / 2))]
  k.front(P.black, box(L, H, 0, 0.5), zf - fl, zf, { holes: [circle(R, 30, 0, y)], top: 0.15 }); k.front(P.black, back(H * 0.96, L * 0.92), zb + 0.9, zf - fl, { holes: [circle(R * 0.98, 30, 0, y)] }); k.front(P.black, back(H * 0.96, L * 0.92), zb, zb + 0.91, { bottom: 0.3 })
  k.at(0, y, zb + 0.8).lie('z').cyl(P.nickel, R * 0.31, D - 2.2, 0, 0, 0, 0.3); k.at(0, y, zf - fl - 1).lie('z').ring(P.nickel, R * 0.93, R * 0.05, 0, 0, 0, 26, 6)
  k.box(P.nickel, L * 0.5, H * 0.5, 0.3, 0, 0.2, zb + 0.14, 0.03); legs(v, p.T, 0.5, { k: P.nickel }); leads(v, { form: 'flat', y: 0.3, t: 0.3, k: P.nickel }); pegs(v, p.T)
}

export function audio(p: Part): void {
  const { pk, name } = p
  if (!pk.flat) {
    // stehend: Block mit Gewindebuchse nach oben
    const { k, L, D, H } = p, s = Math.min(L, D), h = Math.min(H * 0.55, 5.2), r = Math.min(3, s * 0.36), z = D > L * 1.1 ? 0 : 0
    k.box(P.black, L, h, D, 0, 0, 0, 0.2); k.turn(P.nickel, [[r + 0.7, h], [r + 0.7, h + 0.4], [r, h + 0.4], [r, H - 0.3], [r - 0.3, H], [1.85, H], [1.85, h * 0.4], [0, h * 0.4]], 0, 0, z, 30); for (let i = 0; i < Math.floor((H - h - 0.8) / 0.5); i++) k.ring(P.nickel, r, 0.1, 0, h + 0.7 + i * 0.5, z, 26, 5)
    k.cyl(P.hole, 1.84, 0.02, 0, H - 1.6, z); legs(p, p.T, 0.4, { shape: 'flat', fill: 0.7 }); leads(p, { form: 'flat', y: 0.2 }); return
  }
  const v = facing(p, openSide(p)), { k, L, D, H } = v, big = H > 11 || /6\.35|NMJ/.test(name), zf = D / 2, zb = -D / 2, bore = big ? 3.3 : /2\.5MM|2\.5-/.test(name) ? 1.3 : 1.85, r = Math.min(big ? 5.9 : 3, H * 0.48, L * 0.45), nose = clamp(D * (big ? 0.3 : 0.14), 0.8, big ? 9 : 2.6), y = Math.min(H / 2, H - r - 0.02), face = zf - nose
  k.front(P.black, box(L, H, 0, 0.25), zb, face, { holes: [], top: 0.12, bottom: 0.12 }); const c = k.at(0, y, face - 0.05).lie('z')
  c.turn(big ? P.nickel : P.black, [[r, 0], [r, nose - 0.25], [r - 0.2, nose + 0.05], [bore + 0.25, nose + 0.05]], 0, 0, 0, 32); c.turn(P.nickel, [[bore + 0.3, nose + 0.04], [bore, nose + 0.04], [bore, 0.1], [0, 0.1]], 0, 0, 0, 26); if (big) { c.slab(P.black, circle(r + 1.6, 6), 0, 1.9, { top: 0.3 }); for (let i = 0; i < 5; i++) c.ring(P.nickel, r, 0.14, 0, 2.6 + i, 0, 30, 5) }
  c.cyl(P.hole, bore * 0.98, 0.02, 0, 0.12); mark(p, H, { view: v, l: L * 0.6, w: (face - zb) * 0.4, z: (face + zb) / 2, max: 1.6 }); leads(v, { form: 'flat', y: 0.25, t: 0.22 }); legs(v, p.T, 0.5, { shape: 'flat', fill: 0.7 }); pegs(v, p.T)
}

/** U.FL: kleiner Kontaktring auf Kunststofffuß */
function ufl(p: Part) {
  const { k, L, D, H } = p, r = Math.min(L, D) * 0.36
  k.box(P.white, Math.min(L, D) * 0.92, 0.35, Math.min(L, D) * 0.92, 0, 0, 0, 0.03); k.turn(P.gold, [[r, 0.3], [r, H * 0.62], [r * 0.9, H * 0.7], [r, H * 0.82], [r, H], [r * 0.82, H], [r * 0.82, 0.4], [0, 0.4]], 0, 0, 0, 28); k.cyl(P.gold, r * 0.22, H * 0.55, 0, 0.35, 0, 0.05); leads(p, { form: 'flat', y: 0.12, t: 0.14, l: Math.min(L, D) * 0.9, w: Math.min(L, D) * 0.9, k: P.gold })
}

/** SMA, MMCX, LEMO, BNC: Flansch und Gewinde- bzw. Bajonettrohr */
export function coax(p: Part): void {
  const { pk, name, H } = p, bnc = pk.style === 'bnc', small = /MMCX|MCX|SMP/.test(name), up = pk.open === undefined && (pk.flat === undefined) && Math.abs(p.L - p.D) < Math.max(1.2, p.L * 0.25), metal = /NICKEL|STEEL/.test(name) || bnc ? P.nickel : P.gold
  /** Rohr mit Innenleiter: Achse nach oben, y0…y1, Außenradius r */
  const barrel = (k: Kit, y0: number, y1: number, r: number) => {
    const ri = r * 0.72, n = Math.floor((y1 - y0 - 1) / 0.55)
    k.turn(metal, [[r * 0.92, y0], [r * 0.92, y1 - 0.2], [r * 0.85, y1], [ri, y1], [ri, y0 + (y1 - y0) * 0.35], [0, y0 + (y1 - y0) * 0.35]], 0, 0, 0, 34)
    if (!small && !bnc) for (let i = 0; i < n; i++) k.ring(metal, r * 0.92, r * 0.08, 0, y0 + 0.5 + i * 0.55, 0, 28, 5); if (bnc) for (const s of [-1, 1]) k.at(s * r * 0.92, y1 - 2.6, 0).lie('x').cyl(metal, 1, s > 0 ? 1.1 : 0.01); if (bnc) k.at(-r * 0.92 - 1.1, y1 - 2.6, 0).lie('x').cyl(metal, 1, 1.1)
    k.cyl(P.white, ri * 0.98, (y1 - y0) * 0.5, 0, y0, 0); k.cyl(P.gold, Math.max(0.35, r * 0.16), (y1 - y0) * 0.32, 0, y0 + (y1 - y0) * 0.5 - 0.02, 0, 0.1); k.cyl(P.hole, Math.max(0.18, r * 0.09), 0.01, 0, y0 + (y1 - y0) * 0.82 - 0.02, 0)
  }
  if (up) {
    const s = Math.min(p.L, p.D), b = small ? H * 0.35 : bnc ? H * 0.35 : Math.min(2, H * 0.2); p.k.slab(bnc ? P.black : metal, corner(p.L, p.D, s * 0.05), 0, b, { top: 0.08 }); barrel(p.k, b - 0.05, H, Math.min(s * 0.46, bnc ? 7.2 : 3.2)); legs(p, p.T, 0.3, { k: P.gold, shape: 'square' }); leads(p, { form: 'flat', y: 0.2, k: P.gold }); return
  }
  const v = facing(p, openSide(p)), { k, L, D } = v, zf = D / 2, zb = -D / 2, edge = /EDGE/.test(name)
  // Flansch dort, wo die Anschlüsse aufhören; davor das Rohr
  const pz = v.pins.length ? edges(v.pins).z1 : 0, r = bnc ? Math.min(7.3, L * 0.49, H * 0.5) : Math.min(3.2, L * 0.46, edge ? 3.2 : H / 2), zm = clamp(edge ? pz : Math.max(pz + 0.6, zf - (bnc ? 20 : 9.5)), zb + 1, zf - 2), y = edge ? H - r * 1.02 : Math.max(r * 1.02, H / 2)
  if (edge) { k.box(metal, Math.min(L, 9.6), Math.min(6.4, 2 * r), 1.6, 0, y - Math.min(6.4, 2 * r) / 2, zm + 0.8, 0.1); for (const q of v.pins) k.box(q.w * q.l > 3 && Math.abs(q.x) > 0.8 || Math.abs(q.x) > 0.8 ? metal : P.gold, Math.min(q.l * 0.8, 1.2), 0.9, q.w * 0.92 + Math.max(0, zm - (q.z + q.w / 2)), q.x, 0, q.z + Math.max(0, zm - (q.z + q.w / 2)) / 2, 0.05); barrel(k.at(0, y, zm + 1.5).lie('z'), 0, zf - zm - 1.5, r); return }
  k.box(bnc ? P.black : metal, L, H, zm - zb, 0, 0, (zb + zm) / 2, bnc ? 0.5 : 0.12); barrel(k.at(0, y, zm - 0.1).lie('z'), 0, zf - zm + 0.1, r); legs(v, p.T, 0.3, { k: P.gold, shape: 'square' }); leads(v, { form: 'flat', y: 0.2, k: P.gold })
}

const zb0 = (v: View) => -v.D / 2
/** Stifte, die hinten aus dem Körper kommen und zur Bohrung abgewinkelt sind; liegt die Bohrung unter dem Körper, gehen sie gerade nach unten */
function rearLegs(v: View, T: number, zb: number, y: (z: number) => number, k: Paint = P.tin) {
  for (const q of v.pins) if (q.hole) { if (q.hole.z < zb - 0.15) { const h = y(q.hole.z); v.k.wire(k, [[q.hole.x, h, zb + 0.1], [q.hole.x, h, q.hole.z], [q.hole.x, -T - 1.2, q.hole.z]] as V3[], 0.3, 0.6, 6); joint(v, q, T, 0.3) } else leg(v, q, T, 0.6, { k }) }
}

/** DIN 41612, Mini-DIN, Bananenbuchse */
function din(p: Part) {
  const { pk, name } = p
  if (/Banane/.test(pk.label)) {
    const v = facing(p, openSide(p)), { k, L, D, H } = v, zf = D / 2, col = /_?7350B|BLACK|SCHWARZ|BLAU|BLUE/.test(name) ? (/BLU|BLAU/.test(name) ? P.blue : P.black) : /7350Y|YELLOW|GELB/.test(name) ? P.yellow : /GREEN|7350G|GRÜN/.test(name) ? P.green : P.red, r = Math.min(L, H) / 2
    const c = k.at(0, H - r, -D / 2 + D * 0.2).lie('z'); c.turn(col, [[r * 0.72, 0], [r * 0.72, D * 0.72], [r, D * 0.72], [r, D * 0.8 - 0.4], [r - 0.4, D * 0.8], [2.6, D * 0.8], [2.1, D * 0.78], [2.1, D * 0.3], [0, D * 0.3]], 0, 0, 0, 34); k.box(P.nickel, r * 0.9, H - r, 0.8, 0, 0, -D / 2 + D * 0.2, 0.05); k.at(0, H - r, -D / 2).lie('z').cyl(P.nickel, r * 0.4, D * 0.22); void zf; legs(v, p.T, 0.6, { k: P.nickel }); return
  }
  if (Math.max(p.L, p.D) > 40) {
    const up = pk.open === undefined, v0 = facing(p, up ? (p.L >= p.D ? 270 : 0) : openSide(p)), v = up ? upright(v0) : v0, { k, L, D, H } = v, zf = D / 2, male = /MALE/.test(name) && !/FEMALE/.test(name), rows = clamp(Math.round((v0.pins.length ? edges(v0.pins).z1 - edges(v0.pins).z0 : 5) / 2.54) + 1, 1, 3), n = Math.max(1, Math.round((edges(v0.pins).x1 - edges(v0.pins).x0) / 2.54)), body = paint(0xb9b39a)
    k.box(body, L, H, D * 0.5, 0, 0, -D * 0.25, 0.2); const w = L * 0.92
    if (male) { k.front(body, rect(w, H * 0.96, 0, H / 2), -0.1, zf, { holes: [rect(w - 2.4, H * 0.96 - 2.4, 0, H / 2)] }); for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) k.box(P.gold, 0.6, 0.6, D * 0.36, (i - (n - 1) / 2) * 2.54, H / 2 - 0.3 + (r - (rows - 1) / 2) * 2.54, D * 0.18) }
    else { k.box(body, w * 0.98, H * 0.8, D * 0.5, 0, H * 0.1, D * 0.25, 0.3); for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) k.box(P.hole, 1, 1, 0.01, (i - (n - 1) / 2) * 2.54, H / 2 - 0.5 + (r - (rows - 1) / 2) * 2.54, zf - 0.004) }
    if (up) legs(p, p.T, 0.6); else rearLegs(v, p.T, zb0(v), q => 2 + Math.max(0, zb0(v) - q) * 0.7); return
  }
  const v = facing(p, openSide(p)), { k, L, D, H } = v, zf = D / 2, r = Math.min(4.8, L * 0.38, H * 0.42), y = H * 0.52, n = p.pins.filter(q => q.hole).length, m = clamp(n > 5 ? 6 : n, 3, 8)
  k.front(P.black, box(L, H, 0, 0.4), -D / 2, zf, { holes: [circle(r, 34, 0, y)], top: 0.2 }); k.front(P.black, circle(r, 34, 0, y), -D / 2, zf - 3); k.at(0, y, zf - 3).lie('z').turn(P.steel, [[r, 0], [r, 3], [r - 0.35, 3], [r - 0.35, 0]], 0, 0, 0, 34)
  for (let i = 0; i < m; i++) { const a = (200 + 320 * i / m) * Math.PI / 180; k.at(Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, zf - 3).lie('z').cyl(P.hole, 0.45, 0.02, 0, 0.004) } legs(v, p.T, 0.5)
}

/** Kaltgerätestecker C14 */
function iec(p: Part) {
  const v = facing(p, openSide(p)), { k, L, D, H } = v, zf = D / 2, w = Math.min(L, 48), o = corner(24, 17, [0.5, 0.5, 5, 5], false, 0, H / 2)
  k.front(P.black, corner(L, H, 5, true, 0, H / 2), zf - 4, zf, { holes: [o, ...(L > 44 ? [circle(1.7, 18, -20, H / 2), circle(1.7, 18, 20, H / 2)] : [])], top: 0.4 }); k.front(P.black, box(Math.min(w, 30), Math.min(H * 0.86, 24), H * 0.06, 1), -D / 2, zf - 4, { holes: [o] }); k.front(P.black, o, -D / 2, zf - 17)
  for (const [x, y] of [[-7, -2], [7, -2], [0, 2]]) k.box(P.nickel, 2, 4, 14, x, H / 2 + y - 2, zf - 10); legs(v, p.T, 1, { k: P.nickel })
}

// ---------- Folien- und Kabelstecker ----------

/** Folienstecker: Gehäuse mit Schlitz vorn, Verriegelungsklappe, Kontakte hinten genau auf den Pads */
function fpc(p: Part) {
  const { pk, name } = p, up = !pk.flat, v0 = facing(p, up ? (p.L >= p.D ? 270 : 0) : openSide(p)), v = up ? upright(v0) : v0, { k, L, D, H } = v, zf = D / 2, zb = -D / 2, { sig } = signals(v0), dark = /HIROSE_FH(?:26|35|41|52)|BLACK|HC-FPC|AFC\d/.test(name), body = dark ? P.black : P.cream, flap = dark ? paint(0x3a3c40) : /AFA07|XJ|WE_687|WUERTH/.test(name) ? P.black : paint(0x6b4a2c)
  const xs = sig.map(q => q.x), w = xs.length ? Math.min(L - 1, Math.max(...xs) - Math.min(...xs) + (pk.pitch ?? 0.5) * 2.2) : L * 0.8, ys = H * 0.46, t = Math.max(0.28, H * 0.17)
  // Boden, Rückwand, Seiten; dazwischen der Schlitz
  k.box(body, L, ys, D * 0.92, 0, 0.02, -D * 0.04, 0.05); k.box(body, L, H - 0.02, D * 0.42, 0, 0.02, zb + D * 0.21, 0.08); for (const s of [-1, 1]) k.box(body, (L - w) / 2, H - 0.05, D * 0.86, s * (L + w) / 4, 0.02, -D * 0.05, 0.06)
  const df = Math.min(D * 0.36, 2.6); k.box(P.hole, w, t, D * 0.5, 0, ys - 0.005, D * 0.12); k.box(flap, L * 0.985, H - ys - t, df, 0, ys + t, zf - df / 2, 0.06); for (const s of [-1, 1]) k.box(flap, (L - w) / 2 * 0.8, H * 0.5, D * 0.2, s * (L / 2 - (L - w) / 4 * 0.8), H * 0.4, zf - D * 0.1, 0.05)
  // Kontaktfedern sind im Schlitz und auf der Rückseite zu sehen
  for (const q of sig) k.box(P.gold, Math.max(0.1, (up ? q.l : q.l) * 0.6), 0.03, D * 0.3, q.x, ys + 0.002, D * 0.18)
  leads(v0, { form: 'flat', y: 0.15, t: 0.14, only: q => sig.includes(q) }); tabs(v0, q => !sig.includes(q), P.tin); legs(v0, p.T, 0.4, { shape: 'flat', fill: 0.6 }); pegs(v0, p.T, body)
}

const HOUSING: [RegExp, Paint][] = [[/MICRO-?FIT|HPM-|STOCKO|BLACK|SCHWARZ|-BK\b/, P.black], [/(?:^|[ :_-])(?:VH|EH|XH|PH|ZH|GH|SH|KK|SUR)/, P.white]]
/** Kabelstecker-Wanne (JST, Molex …), stehend oder liegend */
function wafer(p: Part) {
  const { pk, name, T } = p, body = HOUSING.find(e => e[0].test(name))?.[1] ?? P.cream, pitch = pk.pitch ?? 2, pin = clamp(pitch * 0.25, 0.2, 0.9)
  if (pk.flat) {
    const v = facing(p, openSide(p)), { k, L, D, H } = v, zf = D / 2, zb = -D / 2, { sig } = signals(v), t = clamp(H * 0.13, 0.25, 0.9), cav = Math.min(D * 0.66, H * 1.5), rows = [...new Set(sig.map(q => Math.round(q.z)))].length > 1 && sig.length % 2 === 0 && H > 6 ? 2 : 1
    k.front(body, box(L, H - 0.02, 0.02, 0.1), zf - cav, zf, { holes: [rect(L - 2.4 * t, H - 2.2 * t, 0, H / 2)], top: 0.06 }); k.front(body, box(L, H - 0.02, 0.02, 0.1), zb, zf - cav + 0.01, { bottom: 0.06 })
    // Rastfenster in der Oberseite
    if (L > 4) for (const s of [-1, 1]) k.box(P.darkGrey, Math.min(1.4, L * 0.12), 0.008, cav * 0.34, s * (L / 2 - Math.min(2, L * 0.24)), H - 0.004, zf - cav * 0.3)
    const xs = [...new Set(sig.map(q => Math.round(q.x * 20) / 20))].sort((a, b) => a - b), use = rows === 2 ? xs.filter((_, i) => i % 2 === 0) : xs
    for (const x of use) for (let r = 0; r < rows; r++) k.box(P.tin, pin, pin, cav * 0.72, x, H / 2 - pin / 2 + (rows === 2 ? (r - 0.5) * H * 0.4 : 0), zf - cav * 0.64, 0.02)
    leads(v, { y: Math.min(H * 0.3, 0.7), only: q => sig.includes(q) }); tabs(v, q => !sig.includes(q), P.tin)
    for (const q of v.pins) if (q.hole) { if (q.hole.z < zb - 0.1) { const y = H * 0.45; k.wire(P.tin, [[q.hole.x, y, zb + 0.1], [q.hole.x, y, q.hole.z], [q.hole.x, -T - 1.1, q.hole.z]] as V3[], pin * 0.52, 0.5, 6); joint(v, q, T, pin * 0.52) } else leg(v, q, T, 0.4, { shape: 'square', d: pin * 1.2 }) } pegs(v, T, body); return
  }
  // stehend: Wanne nach oben offen; die Seite mit den Schlitzen steht weiter über die Stifte
  const e0 = edges(p.pins), long = p.L >= p.D, over = long ? (p.D / 2 - e0.z1) - (e0.z0 + p.D / 2) : (p.L / 2 - e0.x1) - (e0.x0 + p.L / 2), v = facing(p, long ? (over >= 0 ? 270 : 90) : over >= 0 ? 0 : 180), { k, L, D, H } = v, { sig } = signals(v), t = clamp(D * 0.13, 0.25, 0.95)
  if (/HPM-/.test(name)) {
    // Leistungsstiftleiste: niedriger Sockel, kräftige Stifte
    const h = Math.min(3, H * 0.24); k.box(body, L, h, D, 0, 0, 0, 0.15); for (const q of sig) { const c = q.hole ?? q; k.box(P.tin, 1.6, H, 0.8, c.x, 0, c.z, 0.2) } legs(v, T, 0.4, { shape: 'square', fill: 0.6 }); return
  }
  if (/KK|2510|AE-?6410|22-?27|47053|5045/.test(name) && !/SMD/.test(name)) {
    const h = Math.min(3.2, H * 0.32); k.box(body, L, h, D, 0, 0, 0, 0.1); k.box(body, L * (L > 6 ? 0.82 : 0.96), H * 0.72, D * 0.16, 0, h - 0.1, -D / 2 + D * 0.08, 0.1); for (const q of sig) { const c = q.hole ?? q; k.box(P.tin, pin, H, pin, c.x, 0, c.z, 0.06) } legs(v, T, 0.4, { shape: 'square', d: pin * 1.2 }); return
  }
  const f = clamp(H * 0.34, 0.5, 3.4)
  if (/MINI-?FIT|MICRO-?FIT|HPM|SABRE|POWER/.test(name) && sig.length) {
    // Einzelkammern
    const two = sig.some(q => q.z < -0.5) && sig.some(q => q.z > 0.5), w = Math.min(pitch * 0.8, L * 0.86, D * (two ? 0.41 : 0.86)), holes = sig.map(q => corner(w, Math.min(w, D * 0.82), [0, 0, w * 0.2, w * 0.2], false, (q.hole ?? q).x, clamp((q.hole ?? q).z, -D / 2 + w * 0.56, D / 2 - w * 0.56))); k.box(body, L, f, D, 0, 0.1, 0, 0.1); k.slab(body, corner(L, D, 0.3), f, H, { holes, top: 0.08 })
  } else {
    k.box(body, L, f, D, 0, 0.05, 0, 0.08); const h = H - f + 0.02, gap = L > 4 ? Math.min(1.3, L * 0.12) : 0
    k.box(body, L, h, t, 0, f - 0.02, -D / 2 + t / 2, 0.05); for (const s of [-1, 1]) k.box(body, t, h, D, s * (L - t) / 2, f - 0.02, 0, 0.05)
    // Vorderwand mit zwei Schlitzen für die Rastnasen
    const a = L * 0.5 - t - gap * 1.6; if (gap) { k.box(body, a * 2 - gap, h, t, 0, f - 0.02, D / 2 - t / 2, 0.05); for (const s of [-1, 1]) k.box(body, L / 2 - a - gap / 2, h, t, s * (L / 2 + a + gap / 2) / 2, f - 0.02, D / 2 - t / 2, 0.05) } else k.box(body, L, h, t, 0, f - 0.02, D / 2 - t / 2, 0.05)
  }
  // Stifte stehen über den Pads, bei SMD in der Mitte der Wanne
  for (const q of sig) { const c = q.hole ?? q; k.box(P.tin, pin, H * 0.78 - f * 0.5, pin, c.x, f * 0.5, q.hole ? clamp(c.z, -D / 2 + t + pin, D / 2 - t - pin) : 0, 0.03) }
  leads(v, { y: Math.min(0.6, H * 0.15), only: q => sig.includes(q) }); tabs(v, q => !sig.includes(q), P.tin); legs(v, T, 0.4, { shape: 'square', d: pin * 1.15 }); pegs(v, T, body)
}

/** Platine-zu-Platine-Stecker, Kartensockel */
function b2b(p: Part) {
  const { pk, name, T } = p, quer = p.L >= p.D, sock = /sockel/i.test(pk.label), v = facing(p, sock || pk.open !== undefined ? openSide(p, 0.8) : quer ? 270 : 0), { k, L, D, H } = v, { sig } = signals(v), tan = /DF40|AXK|AXT|SLIMSTACK/.test(name), body = tan ? paint(0x2a2320) : P.black
  if (sock) {
    const slim = D > 12 && L > 50, ram = /Speicher/.test(pk.label), sim = /SIM|DIMM/.test(name) && D < 14 && L > 60
    if (sim) {
      // Steckplatz für Speicherriegel: Schlitz oben, Riegel an den Enden
      k.box(body, L, H * 0.62, D, 0, 0, 0, 0.3); k.box(P.hole, L * 0.86, 0.01, Math.min(1.6, D * 0.24), 0, H * 0.62 - 0.004, 0); for (const s of [-1, 1]) k.box(P.nickel, 2.4, H, D * 0.62, s * (L / 2 - 1.8), 0, 0, 0.2); legs(v, T, 0.5); leads(v); return
    }
    const slot = Math.min(1.4, H * 0.3), y = H * (ram ? 0.5 : 0.42), arm = slim ? Math.min(4, L * 0.05) : 0, dz = slim ? D * 0.3 : D, z0 = -D / 2 + dz / 2
    k.box(body, L, y, dz, 0, 0, z0, 0.1); k.box(body, L, H - y - slot, dz * 0.82, 0, y + slot, z0 - dz * 0.09, 0.1); k.box(body, L, H, dz * 0.4, 0, 0, z0 - dz * 0.3, 0.1); k.box(P.hole, L * 0.9, slot, dz * 0.3, 0, y, z0 + dz * 0.1)
    for (const s of [-1, 1]) k.box(body, Math.max(arm, L * 0.03), H, slim ? D : dz, s * (L / 2 - Math.max(arm, L * 0.03) / 2), 0, slim ? 0 : z0, 0.1); if (slim) for (const s of [-1, 1]) k.box(P.steel, arm * 0.5, H * 0.8, D * 0.5, s * (L / 2 - arm * 0.9), H * 0.1, D * 0.2, 0.05)
    const xs = [...new Set(sig.map(q => Math.round(q.x * 20) / 20))]; if (xs.length < 200) for (const x of xs) k.box(P.gold, 0.2, 0.05, dz * 0.34, x, y + 0.002, z0 + dz * 0.2)
    leads(v, { form: 'flat', y: 0.2, t: 0.14, w: slim ? undefined : dz }); tabs(v, q => !sig.includes(q)); legs(v, T, 0.5); pegs(v, T); return
  }
  // zweireihig: Wanne mit Mittelsteg, Kontakte an den Innenseiten
  const t = clamp(D * 0.16, 0.25, 1.2), f = H * 0.3, plug = /PLUG|HEADER|MALE/.test(name)
  k.box(body, L, f, D, 0, 0.02, 0, 0.05); k.slab(body, corner(L, D, Math.min(0.3, D * 0.08)), f - 0.01, H * (plug ? 0.86 : 1), { holes: [rect(L - 2 * t, D - 2 * t)] }); if (D > 2.4) k.box(body, L - 3.2 * t, H - f, Math.max(0.3, D - 5 * t), 0, f - 0.01, 0, 0.05)
  const ys = sig.length > 260 ? [] : sig; for (const q of ys) k.box(P.gold, Math.max(0.1, q.l * 0.66), H * 0.5, Math.min(0.1, t * 0.4), q.x, H * 0.36, (Math.sign(q.z) || 1) * (D / 2 - t - 0.03), 0.01)
  leads(v, { form: 'flat', y: 0.14, t: 0.12, only: q => sig.includes(q) }); tabs(v, q => !sig.includes(q), P.tin); legs(v, T, 0.4); pegs(v, T, body)
}

/** Federkontakte und Lötstifte: je Anschluss ein Stift */
function pogo(p: Part) {
  const { k, H, L, D, pk } = p, single = p.pins.length <= 2 && /stift/i.test(pk.label)
  if (single) { const q = p.pins[0], r = clamp((q?.hole ? Math.min(q.hole.l, q.hole.w) : 1) * 0.42, 0.25, 1.2), fork = Math.min(L, D) < 0.9 || /FLAT/.test(p.name); if (q?.hole) { k.cyl(P.tin, r, H * (fork ? 0.4 : 0.92) + p.T + 1, q.hole.x, -p.T - 1, q.hole.z, r * 0.4); joint(p, q, p.T, r) } if (fork) { const v = facing(p, L >= D ? 270 : 0); v.k.box(P.tin, v.L, H * 0.68, v.D, 0, H * 0.32, 0, 0.08) } else { k.cyl(P.tin, Math.min(L, D) / 2, 0.5, 0, 0.02, 0, 0.1); k.cyl(P.tin, r, H - 0.4, q?.x ?? 0, 0.4, q?.z ?? 0, r * 0.4) } return }
  const base = Math.min(H * 0.35, 2.5), many = p.pins.length > 1 && Math.max(L, D) > 3; if (many) k.box(P.black, L, base, D, 0, 0, 0, 0.1)
  for (const q of p.pins) { const r = clamp(Math.min(q.l, q.w) * 0.4, 0.25, 1), c = q.hole ?? q; k.cyl(P.gold, r, H * 0.66, c.x, 0.02, c.z, 0.08); k.cyl(P.gold, r * 0.62, H * 0.36, c.x, H * 0.64, c.z, r * 0.4) } if (!many && Math.min(L, D) > 0.5) k.cyl(P.gold, Math.min(L, D) / 2, 0.4, 0, 0, 0, 0.1); legs(p, p.T, 0.3, { k: P.gold })
}

/** Flachstecker 6,3 mm: Zunge mit Rastloch, stehend auf zwei Füßen */
function blade(p: Part) {
  const v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D, H } = v, n = Math.max(1, Math.round(L / 9)), w = Math.min(6.3, L), two = D > 4 && p.pins.length >= 2
  if (two) { for (const s of [-1, 1]) for (const q of [-1, 1]) k.box(P.tin, L * 0.32, H, 0.5, s * L * 0.33, 0, q * D * 0.34, 0.05); k.box(P.black, L, H * 0.45, D, 0, 0, 0, 0.3); legs(v, p.T, 0.4); return }
  for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * L / n; k.front(P.tin, corner(w, H, [0.2, 0.2, 1, 1], false, x, H / 2), -0.4, 0.4, { holes: [circle(0.9, 16, x, H * 0.6)] }) } if (D > 1.2) k.box(P.tin, L, 0.5, D, 0, 0, 0, 0.05); legs(v, p.T, 0.5); leads(v, { form: 'flat', y: 0.3 })
}

/** Große, flache Fläche auf Kontaktreihen: eine aufgesteckte zweite Platine */
function daughterBoard(p: Part) {
  const { k, L, D, H, T } = p, t = Math.min(1.6, H * 0.5), y = H - t, groups = new Map<string, Pin[]>()
  for (const q of p.pins) { const s = sideOf(q, L, D), g = Math.abs(s.edge - s.mid) < 6 ? s.deg : 'mitte'; (groups.get(String(g)) ?? groups.set(String(g), []).get(String(g))!).push(q) }
  for (const g of groups.values()) { const e = edges(g); k.box(P.black, Math.min(L, Math.max(1.6, e.x1 - e.x0)) * 0.98, y, Math.min(D, Math.max(1.6, e.z1 - e.z0)) * 0.98, clamp((e.x0 + e.x1) / 2, -L / 2 + 1, L / 2 - 1), 0, clamp((e.z0 + e.z1) / 2, -D / 2 + 1, D / 2 - 1), 0.1) }
  k.slab(P.pcb, corner(L, D, 1, true), y, H); mark(p, H, { on: P.pcb, l: L * 0.7, w: D * 0.3, max: 3 }); leads(p, { form: 'flat', y: 0.15, l: L - 0.6, w: D - 0.6 }); legs(p, T, 0.5)
}

export function connector(p: Part): void {
  switch (p.pk.style) {
    case 'bolt': return bolt(p)
    case 'hdmi': return hdmi(p)
    case 'dsub': return dsub(p)
    case 'audio': return audio(p)
    case 'ufl': return ufl(p)
    case 'sma': case 'bnc': return coax(p)
    case 'sata': return sata(p)
    case 'din': return din(p)
    case 'iec': return iec(p)
    case 'fpc': return fpc(p)
    case 'jst': return wafer(p)
    case 'b2b': return p.pk.open !== undefined && p.pk.flat && !/sockel/i.test(p.pk.label) ? wafer(p) : b2b(p)
    case 'pogo': return pogo(p)
    case 'blade': return blade(p)
    default: {
      // Bauform unbekannt: Wanne mit sichtbaren Kontakten, damit sie nicht wie ein Baustein aussieht
      if (p.L * p.D > 600 && p.H < 7) return daughterBoard(p)
      const v = facing(p, openSide(p)), { k, L, D, H } = v, t = clamp(Math.min(L, D, H) * 0.12, 0.3, 1.4), side = p.pk.open !== undefined
      if (side) { k.front(P.black, box(L, H, 0, 0.2), -D / 2, D / 2, { holes: [rect(L - 3 * t, H - 2.4 * t, 0, H / 2)], top: 0.1 }); k.box(P.black, L - 0.4, H - 0.4, D * 0.4, 0, 0.2, -D * 0.28) } else { k.box(P.black, L, H * 0.4, D, 0, 0, 0, 0.1); k.slab(P.black, corner(L, D, 0.3), H * 0.39, H, { holes: [rect(L - 2 * t, D - 2 * t)], top: 0.08 }); for (const q of v.pins.slice(0, 200)) if (Math.abs(q.x) < L / 2 - t && Math.abs(q.z) < D / 2 - t) k.box(P.gold, 0.5, H * 0.4, 0.5, q.x, H * 0.38, q.z, 0.05) }
      leads(v, { y: Math.min(0.6, H * 0.2) }); legs(v, p.T, 0.5); pegs(v, p.T)
    }
  }
}

// ---------- Klemmen ----------

export function terminal(p: Part): void {
  const { pk, name, T } = p, st = pk.style
  if (/Schraubanschluss/.test(pk.label)) {
    // eingelötete Gewindebuchse
    const { k, L, D, H } = p, s = Math.min(L, D); k.slab(P.tin, corner(L, D, s * 0.12), 0, H * 0.6, { top: 0.15 }); k.turn(P.tin, [[s * 0.42, H * 0.6 - 0.05], [s * 0.42, H - 0.2], [s * 0.4, H], [s * 0.26, H], [s * 0.26, H * 0.3], [0, H * 0.3]], 0, 0, 0, 30); legs(p, T, 0.4, { shape: 'square' }); return
  }
  const open = openSide(p, 1.2), v = facing(p, open), { k, L, D, H } = v, zf = D / 2, zb = -D / 2, holes = v.pins.filter(q => q.hole)
  // Pole: verschiedene Lagen längs der Reihe (Federklemmen haben zwei Stifte je Pol)
  const xs = (holes.length ? holes : v.pins).map(q => q.x).sort((a, b) => a - b).filter((x, i, a) => !i || x - a[i - 1] > 0.6), pitch = xs.length > 1 ? Math.min(...xs.slice(1).map((x, i) => x - xs[i])) : Math.min(L, 6)
  const blue = /BLUE|BLAU|KF301|DG301|KF128|DG128|ALTECH_AK300|WAGO_?236.*BLU|XINYA/.test(name) && !/GREEN/.test(name), body = st === 'spring' ? (/WAGO|PTSA|2601|2060/.test(name) ? paint(0xa9adb0) : /SPT|PHOENIX/.test(name) ? P.green : paint(0x9ba0a3)) : /BLACK|SCHWARZ/.test(name) ? P.black : blue ? paint(0x2068b8) : P.green
  if (st === 'plug') return plugHeader(p, v, body, xs, pitch)
  const w = Math.min(pitch * 0.72, 5.6)
  if (st === 'spring') {
    // Drahtöffnungen vorn, darüber die Entriegelung
    const slope = H > D * 1.3 ? 0.12 : 0.34, hw = Math.min(w * 0.8, 3.2), y = H * 0.36
    const zi = zf - Math.min(4, D * 0.4); k.front(body, rect(L, H * 0.62, 0, H * 0.31), zb, zi); k.front(body, rect(L, H * 0.62, 0, H * 0.31), zi - 0.01, zf, { holes: xs.map(x => circle(hw / 2, 16, x, y)), top: 0.1 }); for (const x of xs) k.front(P.hole, circle(hw / 2 + 0.05, 16, x, y), zi - 0.05, zi + 0.02)
    k.side(body, [{ x: zb, y: H * 0.61 }, { x: zf, y: H * 0.61 }, { x: zf - D * slope * 0.5, y: H * 0.8 }, { x: zf - D * slope, y: H }, { x: zb, y: H }], -L / 2, L / 2)
    const lever = /WAGO|PTSA|SPT/.test(name) ? P.orange : P.white; for (const x of xs) k.box(lever, w * 0.62, 0.7, D * Math.min(0.4, (1 - slope) * 0.6), x, H - 0.7, zb + D * (1 - slope) * 0.55, 0.12); k.slab(body, rect(L, D * (1 - slope), 0, zb + D * (1 - slope) / 2), H - 0.75, H - 0.35)
  } else {
    // Schraubklemme: unten die Drahtöffnungen mit Klemmkäfig, oben Schächte mit Schlitzschrauben
    const lo = H * 0.56, hw = w * 0.9, hh = Math.min(lo * 0.72, hw * 1.15), y0 = Math.max(0.5, H * 0.06), r = Math.min(w * 0.42, D * 0.24), zs = clamp(mean(holes.length ? holes.map(q => q.hole!.z) : [0]), zb + r + 0.8, zf - r - D * 0.2), top = Math.min(D * 0.22, 2.2), cage = zf - Math.min(1.1, D * 0.12)
    // vorn mit Öffnungen, hinten geschlossen
    const zi = zb + D * 0.4, mouth = (x: number) => arcTop(hw, hh, y0).map(q => ({ x: q.x + x, y: q.y }))
    k.front(body, rect(L, lo, 0, lo / 2), zb, zi); k.front(body, rect(L, lo, 0, lo / 2), zi - 0.01, zf, { holes: xs.map(mouth), top: 0.08 })
    for (const x of xs) k.front(P.hole, mouth(x), zi - 0.05, zi + 0.02).front(P.nickel, rect(hw * 0.94, hh * 0.94, x, y0 + hh / 2), cage - 3, cage, { holes: [rect(hw * 0.66, hh * 0.6, x, y0 + hh * 0.42)] })
    k.slab(body, [{ x: -L / 2, y: zb }, { x: L / 2, y: zb }, { x: L / 2, y: zf - top }, { x: -L / 2, y: zf - top }], lo - 0.01, H, { holes: xs.map(x => circle(r, 24, x, zs)), top: 0.12 })
    k.side(body, [{ x: zf - top - 0.01, y: lo }, { x: zf, y: lo }, { x: zf - top - 0.01, y: H - 0.12 }], -L / 2, L / 2)
    for (const [i, x] of xs.entries()) { const y = H - Math.min(1, H * 0.09); k.cyl(P.steel, r * 0.96, 0.6, x, y - 0.6, zs, 0.1, 24); k.at(x, y, zs, 25 + i * 37).box(P.hole, r * 1.86, 0.02, r * 0.3, 0, -0.012); k.box(P.hole, 2 * r, 0.02, 2 * r, x, lo + 0.01, zs) }
    // Trennfuge zwischen den Polen
    for (let i = 1; i < xs.length; i++) k.box(P.darkGrey, 0.08, 0.006, D - top, (xs[i] + xs[i - 1]) / 2, H - 0.003, zb + (D - top) / 2)
  }
  legs(v, T, 0.4, { shape: 'square', fill: 0.62 }); pegs(v, T, body)
}
/** Eingelöteter Schraubanschluss: Blechbügel mit Gewindeloch, auf den Seiten der Beine heruntergebogen, Füße in den Bohrungen */
export function bolt(p: Part): void {
  const { k, L, D, H, T } = p, s = Math.min(L, D), t = clamp(s * 0.11, 0.6, 1.6), m = Math.min(s * 0.3, clamp(s * 0.19, 0.8, 4.2)), low = Math.min(1.5, H * 0.2), collar = H - Math.min(H * 0.5, t * 2.4)
  k.slab(P.tin, corner(L, D, t * 0.8), H - t, H, { holes: [circle(m, 28)], top: 0.12 })
  k.turn(P.tin, [[m, collar], [m + t * 0.7, collar], [m + t * 0.7, H - t + 0.02]], 0, 0, 0, 28).turn(P.nickel, [[m, H - 0.02], [m, collar]], 0, 0, 0, 28)
  const x = !rowsAlongX(p), side = (e: number) => x ? k.box(P.tin, t, H - t - low + 0.05, D * 0.94, e * (L - t) / 2, low, 0, 0.1) : k.box(P.tin, L * 0.94, H - t - low + 0.05, t, 0, low, e * (D - t) / 2, 0.1)
  side(-1); side(1); legs(p, T, low + 0.3); leads(p, { form: 'flat', y: 0.2 })
}
/** Drahtöffnung: Rechteck mit halbrunder Oberkante */
const arcTop = (w: number, h: number, y0: number): Vec2[] => { const r = Math.min(w / 2, h * 0.6); return [{ x: -w / 2, y: y0 }, { x: w / 2, y: y0 }, ...arc(w / 2, 0, 180, 10, 0, 0).map(q => ({ x: q.x, y: y0 + h - r + q.y * r / (w / 2) }))] }

/** Stiftwanne für steckbare Klemmen */
function plugHeader(p: Part, v0: View, body: Paint, xs: number[], pitch: number) {
  const { T, pk } = p, v = pk.flat ? v0 : upright(v0), { k, L, D, H } = v, zf = D / 2, zb = -D / 2, t = clamp(H * 0.1, 0.6, 1.1), deep = D * 0.74, pin = pitch > 4.5 ? 1 : 0.8, yc = H * 0.44
  k.front(body, rect(L, H, 0, H / 2), zf - deep, zf, { holes: [rect(L - 2 * t, H - 2 * t, 0, H / 2)], top: 0.08 }); k.front(body, rect(L, H, 0, H / 2), zb, zf - deep + 0.01, { bottom: 0.08 })
  // Kodierrippen je Pol an der Oberkante
  for (const x of xs) { k.box(body, pitch * 0.12, H * 0.16, deep * 0.9, x - pitch * 0.32, H - t - H * 0.16, zf - deep * 0.45); k.box(body, pitch * 0.12, H * 0.16, deep * 0.9, x + pitch * 0.32, H - t - H * 0.16, zf - deep * 0.45); k.box(P.tin, pin, pin, deep * 0.8, x, yc - pin / 2, zf - deep * 0.58, 0.12) }
  if (/FLANGE|-GF|_GF/.test(p.name)) for (const s of [-1, 1]) { const x = s * (L / 2 - pitch * 0.45); k.at(x, H * 0.5, zf - 0.6).lie('z').turn(P.nickel, [[1.9, 0], [1.9, 0.65], [1.2, 0.65], [1.2, 0.1], [0, 0.1]], 0, 0, 0, 20) }
  legs(v0, T, 0.4, { shape: 'square', d: pin * 1.2 }); pegs(v0, T, body)
}

// ---------- Stift- und Buchsenleisten ----------

/** Reihen und Raster aus den Anschlüssen; Leiste läuft in der Ansicht entlang x */
function strip(p: Part, v: View): { xs: number[]; pitch: number; n: number } {
  const pitch = p.pk.pitch && p.pk.pitch > 0.4 ? p.pk.pitch : 2.54, n = Math.max(1, Math.round(v.L / pitch))
  return { pitch, n, xs: Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * pitch) }
}
/** Kunststoffleiste: Kerben zwischen den Polen, w breit, y0…y1 */
function bar(k: Kit, body: Paint, n: number, pitch: number, w: number, y0: number, y1: number, z = 0) {
  const c = pitch * 0.13, X = n * pitch / 2, top: Vec2[] = [], low: Vec2[] = []
  for (let i = 0; i < n; i++) { const a = -X + i * pitch, b = a + pitch; top.push({ x: a, y: z - w / 2 + c }, { x: a + c, y: z - w / 2 }, { x: b - c, y: z - w / 2 }, { x: b, y: z - w / 2 + c }); low.push({ x: a, y: z + w / 2 - c }, { x: a + c, y: z + w / 2 }, { x: b - c, y: z + w / 2 }, { x: b, y: z + w / 2 - c }) }
  const dedupe = (v: Vec2[]) => v.filter((q, i) => !i || Math.hypot(q.x - v[i - 1].x, q.y - v[i - 1].y) > 1e-4)
  k.slab(body, dedupe([...top, ...low.reverse()]), y0, y1, { top: Math.min(0.1, pitch * 0.04) })
}
/** Vierkantstift mit angefaster Spitze */
const post = (k: Kit, t: number, x: number, z: number, y0: number, y1: number, m: Paint = P.gold) => { k.box(m, t, y1 - y0, t, x, y0, z, t * 0.28) }

export function header(p: Part): void {
  const { pk, T, H } = p, st = pk.style
  if (st === 'shroud') return shroud(p)
  const smd = p.pins.every(q => !q.hole)
  if (pk.flat) {
    // abgewinkelt: Leiste vor den Bohrungen, Stifte waagerecht nach vorn
    const v = facing(p, openSide(p)), { k, D } = v, { pitch, n } = strip(p, v), t = pitch * 0.25, rows = Math.max(1, Math.round(H / pitch)), zf = D / 2, holes = v.pins.filter(q => q.hole), zs = [...new Set(holes.map(q => Math.round(q.hole!.z * 10) / 10))].sort((a, b) => b - a), z0 = Math.max(...holes.map(q => q.hole!.z), ...(holes.length ? [] : v.pins.map(q => q.z)), -D / 2) + pitch * 0.59
    k.box(P.black, n * pitch, H, pitch, 0, 0, z0 + pitch / 2, pitch * 0.05); for (let i = 1; i < n; i++) k.box(P.rubber, pitch * 0.06, 0.006, pitch, -n * pitch / 2 + i * pitch, H - 0.002, z0 + pitch / 2)
    for (const q of holes) { const r = zs.indexOf(Math.round(q.hole!.z * 10) / 10), y = pitch * (clamp(r, 0, rows - 1) + 0.5); k.wire(P.gold, [[q.hole!.x, -T - 1.3, q.hole!.z], [q.hole!.x, y, q.hole!.z], [q.hole!.x, y, zf]] as V3[], t * 0.62, t * 1.2, 4); joint(v, q, T, t / 2) }
    // SMD: Fuß flach auf dem Pad, dann hoch auf die Mitte der Leiste
    if (!holes.length) for (const q of v.pins) k.wire(P.gold, [[q.x, t * 0.62, q.z - q.w * 0.4], [q.x, t * 0.62, q.z + pitch * 0.1], [q.x, pitch / 2, q.z + pitch * 0.35], [q.x, pitch / 2, zf]] as V3[], t * 0.62, t * 0.5, 4)
    return
  }
  const v = facing(p, p.L >= p.D ? 270 : 0), { k, D } = v, { pitch, n, xs } = strip(p, v), t = pitch * 0.25, lift = smd ? Math.min(1, H * 0.12) : 0, h = Math.min(pitch, H * 0.36)
  bar(k, P.black, n, pitch, D, lift, lift + h)
  if (!smd) { for (const q of v.pins) if (q.hole) { post(k, t, q.hole.x, q.hole.z, -T - 1.3, H); joint(v, q, T, t * 0.55) } else post(k, t, q.x, q.z, 0, H); return }
  // SMD: Füße abwechselnd nach vorn und hinten gebogen, Stifte im Raster
  const rows = Math.max(1, Math.round(D / pitch)); for (const x of xs) for (let r = 0; r < rows; r++) post(k, t, x, (r - (rows - 1) / 2) * pitch, lift * 0.5, H)
  leads(v, { form: 'flat', y: t, t, w: 0.2, l: 0.01, width: () => t, k: P.gold })
}

/** Wannenstecker: Kragen mit Kodierkerbe */
function shroud(p: Part) {
  const { pk, T, H } = p, holes = p.pins.filter(q => q.hole), smd = !holes.length, pitch = pk.pitch ?? 2.54, t = pitch * 0.25
  if (pk.flat) {
    const v = facing(p, openSide(p)), { k, L, D } = v, zf = D / 2, hz = Math.max(...v.pins.filter(q => q.hole).map(q => q.hole!.z), -D / 2), zb = Math.min(hz + pitch * 0.8, zf - 5), w = pitch * 0.45, cy = H / 2
    k.front(P.black, box(L, H, 0, 0.2), zb + 2, zf, { holes: [rect(L - 2 * w, H - 2 * w, 0, cy)] }); k.front(P.black, box(L, H, 0, 0.2), zb, zb + 2.01); k.box(P.rubber, 4.4 * pitch / 2.54, 0.02, zf - zb - 2, 0, H - 0.012, (zf + zb + 2) / 2)
    const zs = [...new Set(v.pins.filter(q => q.hole).map(q => Math.round(q.hole!.z * 10) / 10))].sort((a, b) => b - a); for (const q of v.pins) if (q.hole) { const y = cy + (zs.indexOf(Math.round(q.hole.z * 10) / 10) - (zs.length - 1) / 2) * pitch; k.wire(P.gold, [[q.hole.x, -T - 1.3, q.hole.z], [q.hole.x, y, q.hole.z], [q.hole.x, y, zf - 1.4]] as V3[], t * 0.62, t * 1.2, 4); joint(v, q, T, t / 2) } return
  }
  // Kerbe an der Seite, an der Anschluss 1 liegt
  const long = p.L >= p.D, one = p.pins.find(isPin1), v = facing(p, long ? ((one?.z ?? 1) > 0 ? 270 : 90) : (one?.x ?? -1) > 0 ? 0 : 180), { k, L, D } = v, w = Math.min(1.1, D * 0.13) * (pitch < 2 ? 0.8 : 1), f = Math.min(2.2, H * 0.26), key = Math.min(4.4 * pitch / 2.54, L * 0.35), lift = smd ? 0.3 : 0.05
  k.box(P.black, L, f, D, 0, lift, 0, 0.1); k.box(P.black, L, H - f, w, 0, f, -D / 2 + w / 2, 0.08); for (const s of [-1, 1]) { k.box(P.black, w, H - f, D, s * (L - w) / 2, f, 0, 0.08); k.box(P.black, (L - key) / 2, H - f, w, s * (L + key) / 4, f, D / 2 - w / 2, 0.08) }
  const e = edges(v.pins), rows = 2, n = Math.round(v.pins.length / 2); if (smd) { for (let i = 0; i < n; i++) for (let r = 0; r < rows; r++) post(k, t, (i - (n - 1) / 2) * pitch, (r - 0.5) * pitch, 0.3, H - 1.2); leads(v, { form: 'flat', y: t, t, w: D * 0.3, width: () => t * 1.2, k: P.gold }) } else { for (const q of v.pins) if (q.hole) { post(k, t, q.hole.x, q.hole.z, -T - 1.3, H - 1.2); joint(v, q, T, t * 0.55) } } void e
  // Pfeil an Anschluss 1
  const o = v.pins.find(isPin1); if (o) k.slab(P.print, [{ x: (o.hole ?? o).x - 0.6, y: D / 2 - 0.05 }, { x: (o.hole ?? o).x + 0.6, y: D / 2 - 0.05 }, { x: (o.hole ?? o).x, y: D / 2 - w * 0.8 }], H - 0.004, H + 0.001)
}

export function socket(p: Part): void {
  const { pk, T, H } = p, smd = p.pins.every(q => !q.hole)
  if (pk.flat) {
    const v = facing(p, openSide(p)), { k, D } = v, { pitch, n, xs } = strip(p, v), rows = Math.max(1, Math.round(H / pitch)), holes = v.pins.filter(q => q.hole), hz = Math.max(...holes.map(q => q.hole!.z), -D / 2), z0 = Math.min(Math.max(-D / 2, hz + pitch * 0.35), D / 2 - 2), zf = D / 2, zs = [...new Set(holes.map(q => Math.round(q.hole!.z * 10) / 10))].sort((a, b) => b - a), s = pitch * 0.42
    k.box(P.black, n * pitch, H, zf - z0, 0, 0, (zf + z0) / 2, pitch * 0.05); for (const x of xs) for (let r = 0; r < rows; r++) { k.box(P.hole, s, s, 0.012, x, (r + 0.5) * pitch - s / 2, zf - 0.004); for (const q of [-1, 1]) k.box(P.gold, s, s * 0.14, 0.016, x, (r + 0.5) * pitch + q * s * 0.36 - s * 0.07, zf - 0.004) }
    for (const q of holes) { const y = pitch * (clamp(zs.indexOf(Math.round(q.hole!.z * 10) / 10), 0, rows - 1) + 0.5); k.wire(P.gold, [[q.hole!.x, -T - 1.2, q.hole!.z], [q.hole!.x, y, q.hole!.z], [q.hole!.x, y, z0 + 0.1]] as V3[], pitch * 0.14, pitch * 0.3, 4); joint(v, q, T, pitch * 0.12) } return
  }
  const v = facing(p, p.L >= p.D ? 270 : 0), { k, D } = v, { pitch, n, xs } = strip(p, v), rows = clamp(Math.round(v.pins.length / n), 1, 6), body = smd ? Math.min(D, pitch * rows) : D, lift = smd ? 0.25 : 0.02, s = pitch * 0.42
  bar(k, P.black, n, pitch, Math.max(body, pitch * 0.9), lift, H)
  for (const x of xs) for (let r = 0; r < rows; r++) { const z = (r - (rows - 1) / 2) * pitch; k.box(P.hole, s, 0.012, s, x, H - 0.004, z); for (const q of [-1, 1]) k.box(P.gold, s * 0.14, 0.016, s * 0.9, x + q * s * 0.36, H - 0.004, z) }
  legs(v, T, 0.4, { k: P.gold, shape: 'square', d: pitch * 0.27 }); leads(v, { form: 'flat', y: 0.2, t: pitch * 0.12, w: body * 0.6, k: P.gold })
}

/** Hochstromstecker XT30/60/90: Gehäuse mit zwei Rundkontakten; der Gegenstecker mit Kabeln hängt als Gruppe „plug" daran */
export function xt(p: Part): void {
  const { pk, ctx, T } = p, holes = p.pins.filter(q => q.hole), two = (holes.length >= 2 ? holes : p.pins).slice().sort((a, b) => b.l * b.w - a.l * a.w).slice(0, 2), alongX = two.length < 2 || Math.abs(two[0].x - two[1].x) >= Math.abs(two[0].z - two[1].z), lie = !!pk.flat
  const v = facing(p, lie ? openSide(p) : alongX ? 270 : 0), { k, L, D, H } = v, zf = D / 2, zb = -D / 2, pair = two.map(q => v.pins[p.pins.indexOf(q)]).sort((a, b) => a.x - b.x), gap = pair.length > 1 ? Math.max(3, pair[1].x - pair[0].x) : L * 0.46, small = /XT30/.test(p.name + pk.label), body = paint(0xf0b400), red = paint(0xc81e1e), black = paint(0x111113)
  const w = lie ? L : L, h = lie ? H : D, r = Math.min(gap * 0.26, h * 0.3), cable = (g: Kit, x: number, col: Paint, y: number, up: boolean, z: number) => { const a: V3[] = up ? [[x, y, 0], [x, y + 14, 0], [x * 1.2, y + 26, -10], [x * 1.4, y + 30, -40]] : [[x, y, z], [x, y, z + 14], [x * 1.2, y - 2, z + 30], [x * 1.6, -T - 4 + r, z + 56]]; g.wire(col, smooth(a), r * 0.95, 0, 12) }
  // Querschnitt: eine Seite gerundet, die andere eckig – so passt der Stecker nur in einer Lage
  const prof = (q: number): Vec2[] => { const X = w / 2 - q, Y = h / 2 - q, c = Math.min(h * 0.34, 2.6); return [{ x: -X, y: -Y }, { x: X - c, y: -Y }, { x: X, y: -Y + c }, { x: X, y: Y - c }, { x: X - c, y: Y }, { x: -X, y: Y }] }
  const g = lie ? k.at(0, H / 2, 0).lie('z') : k, y0 = lie ? zb : 0, y1 = lie ? zf : H, len = y1 - y0
  g.slab(body, prof(0), y0, y0 + len * 0.45, { top: 0.2, smooth: 20 }); g.slab(body, prof(h * 0.06), y0 + len * 0.44, y1, { holes: [-1, 1].map(s => circle(r * 1.3, 24, s * gap / 2, 0)), top: 0.2 }); g.slab(P.hole, prof(h * 0.1), y0 + len * 0.44, y0 + len * 0.5)
  for (const s of [-1, 1]) g.turn(P.gold, [[r, y0 + len * 0.45], [r, y1 - 0.9], [r * 0.8, y1 - 0.5], [0, y1 - 0.5]], s * gap / 2, 0, 0, 22)
  const plug = k.group('plug', true), pg = lie ? plug.at(0, H / 2, 0).lie('z') : plug, plen = small ? 9 : 14
  pg.slab(body, prof(0), y1 + 0.3, y1 + plen, { top: 0.4 }); for (let i = 0; i < 4; i++) pg.slab(body, prof(-0.15), y1 + plen * 0.3 + i * 1.5, y1 + plen * 0.3 + i * 1.5 + 0.6)
  for (const s of [-1, 1]) { const q = pair[s < 0 ? 0 : pair.length - 1], gnd = q && ctx.isGnd?.(q.net); cable(plug, s * gap / 2, gnd ? black : red, lie ? H / 2 : H + plen - 1, !lie, zf + plen - 1) }
  legs(v, T, 0.5, { k: P.gold }); leads(v, { form: 'flat', y: 0.4, t: 0.5, k: P.gold }); pegs(v, T, body)
}
/** Kabelweg glätten */
function smooth(a: V3[]): V3[] {
  const out: V3[] = [], n = 7
  for (let i = 0; i < a.length - 1; i++) { const p0 = a[Math.max(0, i - 1)], p1 = a[i], p2 = a[i + 1], p3 = a[Math.min(a.length - 1, i + 2)]; for (let s = 0; s < n; s++) { const t = s / n; out.push([0, 1, 2].map(j => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t ** 3)) as V3) } }
  return [...out, a[a.length - 1]]
}
