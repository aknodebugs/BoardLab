// Bedienteile, Batterien, Module und mechanische Teile.
import type { SolidBody, Vec2 } from '@core/model'
import { arc, circle, corner, P, paint, rect, type Kit, type Paint } from './kit'
import { clamp, dot, edges, facing, isPin1, joint, leads, legs, mark, marking, mean, openSide, pegs, sideOf, type Part } from './part'

// ---------- Schalter und Taster ----------

export function sw(p: Part): void {
  switch (p.pk.style) {
    case 'dipSwitch': return dipSwitch(p)
    case 'key': return key(p)
    case 'rotary': return rotary(p)
    case 'toggle': return toggle(p)
    case 'slide': return slide(p)
    case 'glass': return reed(p)
    default: return tact(p)
  }
}

function tact(p: Part) {
  const { H, name, T } = p, cap = /WHITE|WEISS|-W\b/.test(name) ? P.white : /RED|ROT\b/.test(name) ? P.red : P.black
  if (p.pk.flat) {
    // liegend: Knopf zeigt nach vorn aus der Platine
    const v = facing(p, openSide(p)), { k, L, D } = v, zb = -D / 2, zf = D / 2, body = Math.min(4, D * 0.55), r = Math.min(1.75, L * 0.24, H * 0.36)
    k.box(P.black, L, H, body * 0.9, 0, 0, zb + body * 0.45, 0.15); k.front(P.steel, corner(L * 0.98, H * 0.96, 0.3, false, 0, H / 2), zb + body * 0.88, zb + body, { holes: [circle(r + 0.2, 22, 0, H * 0.52)] }); k.at(0, H * 0.52, zb + body * 0.8).lie('z').cyl(cap, r, zf - zb - body * 0.8, 0, 0, 0, 0.12); legs(v, T, 0.5, { shape: 'flat', fill: 0.7 }); leads(v, { form: 'flat', y: 0.2 }); pegs(v, T); return
  }
  const { k, L, D } = p, s = Math.min(L, D)
  if (s < 1.6) {
    // sehr schmaler Umriss (nur eine Kante gezeichnet): Taster hochkant
    const v = facing(p, L >= D ? 270 : 0); v.k.box(P.black, v.L, H * 0.8, Math.max(v.D, 0.5), 0, 0, 0, 0.1); v.k.box(cap, v.L * 0.4, H * 0.2, Math.max(v.D, 0.5) * 0.8, 0, H * 0.8); legs(p, T, 0.4); leads(p, { form: 'flat', y: 0.2 }); return
  }
  const small = H < 2.6, hb = small ? H * 0.72 : Math.min(H * 0.8, 3.5), t = small ? 0.12 : 0.2, bl = Math.min(L, s * 1.5), bw = Math.min(D, s * 1.5), r = clamp(s * (small ? 0.26 : 0.29), 0.5, 4), c = Math.min(0.5, s * 0.08)
  k.slab(P.black, corner(L, D, c), 0.03, hb - t, { bottom: 0.05 }); k.slab(P.steel, corner(bl * 0.98, bw * 0.98, c), hb - t - 0.01, hb, { holes: [circle(r + s * 0.045, 28)], top: 0.03 })
  if (!small) for (const x of [-1, 1]) for (const z of [-1, 1]) k.cyl(P.black, s * 0.065, 0.05, x * (bl / 2 - s * 0.14), hb - 0.01, z * (bw / 2 - s * 0.14), 0.03, 12)
  // länglicher Stößel bei länglichem Gehäuse
  if (small && Math.max(L, D) > s * 1.25) { const q = L >= D; k.slab(cap, corner(q ? r * 2.6 : r * 1.9, q ? r * 1.9 : r * 2.6, r * 0.9, true), hb - t - 0.02, H, { top: 0.06 }) } else k.cyl(cap, r, H - hb + t + 0.02, 0, hb - t - 0.02, 0, Math.min(0.15, (H - hb) * 0.3))
  legs(p, T, 0.6, { shape: 'flat', fill: 0.8 }); leads(p, { y: Math.min(hb * 0.45, 0.9), t: 0.18 }); pegs(p, T)
}

function dipSwitch(p: Part) {
  const { H, name } = p, e = edges(p.pins), long = e.x1 - e.x0 >= e.z1 - e.z0 && p.L >= p.D || p.L > p.D * 1.4, one = p.pins.find(isPin1), v = facing(p, long ? ((one?.z ?? 1) > 0 ? 270 : 90) : (one?.x ?? -1) > 0 ? 0 : 180), { k, L, D } = v
  const n = Math.max(1, Math.round(p.pins.length / 2)), pitch = n > 1 ? Math.min((L - 1) / n, Math.max(1, p.pk.pitch ?? 2.54, (L - 2) / n * 0.86)) : L * 0.5, body = /BLUE|BLAU/.test(name) ? P.blue : /BLACK|COPAL|418121/.test(name) ? P.black : P.red, piano = /PIANO/.test(name), h = piano ? H * 0.75 : H - Math.min(0.5, H * 0.1), w = pitch * 0.56, sl = Math.min(D * 0.52, 4)
  k.box(body, L, h, D, 0, 0, 0, 0.1)
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * pitch
    if (piano) k.side(P.white, [{ x: D * 0.02, y: h * 0.7 }, { x: D / 2 - 0.05, y: h * 0.7 }, { x: D / 2 - 0.05, y: h * 0.95 }, { x: D * 0.2, y: H }, { x: D * 0.02, y: H }], x - w * 0.6, x + w * 0.6)
    else { k.box(P.hole, w, 0.01, sl, x, h - 0.003); k.box(P.white, w * 0.86, H - h + 0.05, sl * 0.42, x, h - 0.05, sl * 0.26, 0.04) }
    if (!piano && D > 5) k.text({ lines: [String(i + 1)], l: pitch * 0.8, w: 1.1, x, z: D / 2 - 0.95, y: h, turn: -v.turn * (p.flip ? -1 : 1), ink: 0xffffff })
  }
  if (!piano && D > 5) k.text({ lines: ['ON'], l: 2, w: 1.1, x: -(n - 1) / 2 * pitch, z: -D / 2 + 0.95, y: h, turn: -v.turn * (p.flip ? -1 : 1), ink: 0xffffff })
  legs(p, p.T, 0.6, { shape: 'flat', fill: 0.7 }); leads(p, { y: Math.min(H * 0.35, 1.2), t: 0.2 })
}

/** Mechanischer Tastenschalter (Kreuzstößel) */
function key(p: Part) {
  const { k, L, D, H, name } = p, choc = /CHOC|LOWPROFILE|PG1350/.test(name) || H < 9, s = Math.min(L, D), stem = /RED|ROT/.test(name) ? P.red : /BROWN|BRAUN/.test(name) ? paint(0x7a4a24) : /BLUE|BLAU/.test(name) ? P.blue : paint(0xc9ccd0), h1 = H * (choc ? 0.35 : 0.42), st = Math.min(choc ? 1.8 : 3, H * 0.24), top = H - st
  k.box(P.black, s * 0.985, h1, s * 0.985, 0, 0, 0, 0.3); k.box(P.black, L, 0.9, D, 0, h1 - 0.1, 0, 0.25)
  k.mold(P.black, s * 0.94, s * 0.94, h1 + 0.7, top, 0, 0, choc ? 0.12 : 0.3, 0.02)
  if (choc) { for (const x of [-1, 1]) k.box(stem, 1.2, st + 0.2, 3, x * 2.85, top - 0.2, 0, 0.1); k.box(stem, 8.6, 0.5, 4.4, 0, top - 0.1, 0, 0.1) }
  else { k.cyl(stem, s * 0.2, 0.3, 0, top - 0.02); k.box(stem, 4, st, 1.3, 0, top, 0, 0.12); k.box(stem, 1.3, st, 4, 0, top, 0, 0.12) }
  legs(p, p.T, 0.4, { fill: 0.6 }); pegs(p, p.T, P.black, 5); leads(p, { form: 'flat', y: 0.3 })
}

function rotary(p: Part) {
  const { k, L, D, H, T } = p, s = Math.min(L, D), r = s * 0.36, hb = H * 0.88
  if (/FSM|KSC|TACT/.test(p.name)) { tact(p); return }
  k.box(P.black, L, hb, D, 0, 0, 0, 0.12); k.cyl(P.white, r, H - hb + 0.02, 0, hb - 0.02, 0, 0.06, 32); k.slab(P.black, [{ x: -r * 0.16, y: r * 0.7 }, { x: r * 0.16, y: r * 0.7 }, { x: r * 0.16, y: -r * 0.15 }, { x: r * 0.42, y: -r * 0.15 }, { x: 0, y: -r * 0.78 }, { x: -r * 0.42, y: -r * 0.15 }, { x: -r * 0.16, y: -r * 0.15 }].map(q => ({ x: q.x, y: q.y })), H - 0.004, H + 0.001)
  for (let i = 0; i < 16; i += 2) { const a = i / 16 * Math.PI * 2; k.text({ lines: [i.toString(16).toUpperCase()], l: s * 0.12, w: s * 0.12, x: Math.sin(a) * s * 0.43, y: hb, z: -Math.cos(a) * s * 0.43 * (p.flip ? -1 : 1) }) }
  legs(p, T, 0.5); leads(p, { form: 'flat', y: 0.3 })
}
function toggle(p: Part) {
  const { k, L, D, H, T } = p, hb = H * 0.5, r = Math.min(2.9, Math.min(L, D) * 0.4), h2 = H * 0.24
  k.box(paint(0x1f4f9e), L, hb, D, 0, 0, 0, 0.3); k.box(P.steel, L * 0.96, 0.4, D * 0.96, 0, hb - 0.1, 0, 0.05); k.cyl(P.nickel, r, h2, 0, hb + 0.2, 0, 0.2); for (let i = 0; i < 3; i++) k.ring(P.nickel, r, 0.12, 0, hb + 0.7 + i * h2 * 0.28, 0, 24, 5); const g = k.at(0, hb + h2, 0, L >= D ? 0 : 90).tilt(-14, 'z'); g.turn(P.steel, [[0.8, 0], [1.25, (H - hb - h2) * 0.85], [0.9, (H - hb - h2) * 1.0], [0, (H - hb - h2) * 1.02]], 0, 0, 0, 16); legs(p, T, 0.6, { shape: 'flat', fill: 0.7 })
}
function slide(p: Part) {
  const { pk, H, T } = p
  const side = pk.open === undefined ? undefined : facing(p, pk.open)
  // „Vorderseite" an der Schmalseite kommt nur von unsymmetrischen Pads: dann sitzt der Schieber oben
  if (side && side.L >= side.D * 0.95 && !/STRAIGHT/.test(p.name)) {
    // Schieber an der Vorderseite
    const v = side, { k, L, D } = v, kn = clamp(D * 0.28, 0.6, 3.5), zf = D / 2, db = D - kn, h = H, y = h * 0.5
    k.box(P.black, L * 0.98, h * 0.9, db * 0.94, 0, 0.02, -kn / 2, 0.08); k.box(P.steel, L, Math.max(0.12, h * 0.1), db, 0, h - Math.max(0.12, h * 0.1), -kn / 2, 0.03); k.front(P.steel, rect(L, h * 0.94, 0, h * 0.53), zf - kn - 0.12, zf - kn, { holes: [rect(L * 0.56, h * 0.42, 0, y)] }); k.box(P.black, L * 0.24, h * 0.38, kn + 0.4, -L * 0.13, y - h * 0.19, zf - (kn + 0.4) / 2, 0.08)
    legs(v, T, 0.4, { shape: 'flat', fill: 0.7 }); leads(v, { form: 'flat', y: 0.15, t: 0.15 }); pegs(v, T); return
  }
  const v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D } = v, hb = H * 0.6; k.box(P.black, L * 0.98, hb * 0.5, D * 0.97, 0, 0.05, 0, 0.1); k.slab(P.steel, corner(L, D, 0.2), hb * 0.4, hb, { holes: [rect(L * 0.5, D * 0.42)], top: 0.08 }); k.box(P.hole, L * 0.6, 0.02, D * 0.5, 0, hb * 0.7); k.box(P.black, L * 0.2, H - hb * 0.7, D * 0.34, -L * 0.13, hb * 0.7, 0, 0.12); legs(v, T, 0.5, { shape: 'flat', fill: 0.7 }); leads(v, { form: 'flat', y: 0.2 }); pegs(v, T)
}
function reed(p: Part) {
  const v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D, H, pins } = v, r = Math.min(D, H * 0.82) / 2, y = H - r, c = k.at(-L / 2, y, 0).lie('x'), e = Math.min(1.2, L * 0.1)
  c.turn(paint(0xb9d8c4, 'glass'), [[r * 0.3, 0], [r * 0.9, e * 0.5], [r, e], [r, L - e], [r * 0.9, L - e * 0.5], [r * 0.3, L]], 0, 0, 0, 20); c.box(P.steel, 0.2, L * 0.56, r * 0.9, 0.12, 0, 0, 0.02); c.box(P.steel, 0.2, L * 0.56, r * 0.9, -0.12, L * 0.44, 0, 0.02)
  for (const q of pins) { const s = Math.sign(q.x) || 1, out = Math.max(L / 2 + 0.3, Math.abs(q.x)); k.at(0, 0, q.z * 0).sheet(P.tin, [[s * (L / 2 - 0.1), y], [s * (out - Math.min(0.8, y)), y], [s * out, 0.12], [s * (Math.abs(q.x) + q.l / 2 - 0.2), 0.12]], 0.22, Math.min(q.w * 0.7, 1.4)) } legs(v, p.T, y)
}

// ---------- Potentiometer, Drehgeber ----------

export function pot(p: Part): void {
  const { pk, H, T } = p, st = pk.style ?? 'knob'
  if (st === 'trim') return trim(p)
  if (st === 'fader') {
    const v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D } = v, hb = Math.min(H * 0.86, 6.5), w = Math.min(D * 0.22, 1.8)
    k.box(P.steel, L, hb * 0.98, D, 0, 0, 0, 0.3); k.slab(P.steel, corner(L, D, 0.3), hb - 0.2, hb, { holes: [rect(L * 0.84, w)] }); k.box(P.hole, L * 0.84, 0.01, w, 0, hb - 0.002); k.box(P.black, 1.4, H - hb + 0.1, Math.min(4, D * 0.44), -L * 0.12, hb - 0.1, 0, 0.1); for (const s of [-1, 1]) k.cyl(P.hole, 1, 0.012, s * (L / 2 - 2.6), hb - 0.003); legs(p, T, 0.5, { shape: 'flat', fill: 0.7 }); return
  }
  const enc = st === 'encoder'
  if (pk.flat) {
    // liegend: Trimmer mit seitlicher Spindel bzw. Poti mit waagerechter Achse
    const v = facing(p, openSide(p)), { k, L, D } = v; if (Math.min(L, D) < 6) { trim(p); return }
    const zf = D / 2, r = 3, dd = D * 0.45; k.box(P.steel, L, H, dd, 0, 0, -D / 2 + dd / 2, 0.3); const c = k.at(0, H * 0.55, -D / 2 + dd).lie('z'); c.cyl(P.brass, 3.5, Math.min(5, D * 0.22)); c.cyl(P.alu, r, zf + D / 2 - dd, 0, 0, 0, 0.3); legs(v, T, 0.6); return
  }
  // stehend: Blechgehäuse auf Kunststoffboden, Gewindebuchse, abgeflachte Achse
  const { k, L, D } = p, s = Math.min(L, D), low = H < 3
  if (low) { k.box(P.black, L, H * 0.7, D, 0, 0, 0, 0.1); k.cyl(P.steel, s * 0.42, H * 0.3, 0, H * 0.7, 0, 0.1, 36); k.cyl(P.hole, s * 0.16, 0.01, 0, H - 0.004); leads(p, { form: 'flat', y: 0.2 }); legs(p, T, 0.4); return }
  const big = H > 10.5, hb = big ? Math.min(6.8, H * 0.42) : H * 0.7, sq = Math.max(L, D) < s * 1.35, w = sq ? L : Math.min(L, s * 1.15), d = sq ? D : Math.min(D, s * 1.15), hole = p.pins.filter(q => q.hole), sig = hole.filter(q => q.l * q.w < 9), cx = sq ? 0 : clamp(-mean(sig.map(q => q.x)) * 0.35, -(L - w) / 2, (L - w) / 2), cz = sq ? 0 : clamp(-mean(sig.map(q => q.z)) * 0.35, -(D - d) / 2, (D - d) / 2)
  if (!sq) k.box(P.black, L, Math.min(1.6, hb * 0.3), D, 0, 0.1, 0, 0.15)
  k.box(P.black, w, hb * 0.55, d, cx, 0.1, cz, 0.2); k.box(enc ? P.steel : paint(0xa9adb1, 'brushed'), w * 0.985, hb * 0.5, d * 0.985, cx, hb * 0.5, cz, 0.35)
  const rb = Math.min(3.5, s * 0.34), h2 = big ? Math.min(6.5, (H - hb) * 0.4) : (H - hb) * 0.45, ra = rb * 0.857
  k.turn(P.nickel, [[rb + 0.4, hb - 0.01], [rb + 0.4, hb + 0.3], [rb, hb + 0.3], [rb, hb + h2 - 0.2], [rb - 0.2, hb + h2], [0, hb + h2]], cx, 0, cz, 32); if (big) for (let i = 0; i < Math.floor((h2 - 0.8) / 0.6); i++) k.ring(P.nickel, rb, 0.1, cx, hb + 0.8 + i * 0.6, cz, 28, 5)
  // Achse: oben auf der Hälfte abgeflacht
  const y1 = hb + h2, cut = big ? H - Math.min(9, (H - y1) * 0.75) : H; k.cyl(P.alu, ra, cut - y1 + 0.02, cx, y1 - 0.02, cz, big ? 0 : 0.2, 28); if (big) k.slab(P.alu, arc(ra, 120, 420, 24, 0, 0).map(q => ({ x: q.x + cx, y: q.y + cz })), cut - 0.01, H, { top: 0.25, smooth: 25 })
  if (!big) k.box(P.hole, ra * 1.6, 0.012, 0.6, cx, H - 0.004, cz)
  legs(p, T, 0.6, { shape: 'flat', fill: 0.7 }); leads(p, { form: 'flat', y: 0.3 })
}
/** Trimmer: Drehscheibe mit Schlitz oder kleine Messingspindel */
function trim(p: Part) {
  const { H, name, T, pk } = p, cap = /Trimmkondensator/.test(pk.label), v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D } = v, s = Math.min(L, D), smd = p.pins.every(q => !q.hole), multi = !cap && !smd && (/32[69]\d|3006|3005|3009|3299|3266|3339/.test(name) || L > D * 1.4), body = cap ? (/BLUE|BLAU/.test(name) ? P.blue : smd ? P.cream : paint(0x2f8f55)) : smd ? P.black : P.blue
  if (multi) {
    // Spindeltrimmer: Schraube oben an einer Ecke, bei den X/P/Z-Bauformen an der Stirnseite
    k.box(body, L, H - 0.05, D, 0, 0.05, 0, 0.12); const sideways = /(?:32[69]\d|3266|3006|3009|3299)[XPZ]/.test(name) || H < s * 0.9 && !/[WY](?:_|-|$)/.test(name)
    if (sideways) { const c = k.at(L / 2, H * 0.72, -D * 0.0).lie('x'); c.cyl(P.brass, Math.min(1.1, D * 0.22, H * 0.2), 0.012, 0, -0.004); c.box(P.hole, 0.3, 0.016, Math.min(1.9, D * 0.36), 0, -0.004) } else { const x = -L / 2 + Math.min(1.3, L * 0.16), r = Math.min(1.1, D * 0.24); k.cyl(P.brass, r, 0.012, x, H - 0.012); k.at(x, 0, 0, 30).box(P.hole, r * 1.7, 0.002, 0.35, 0, H - 0.001) }
    k.textFront({ lines: [...(name.match(/3\d{3}[A-Z]?/)?.[0] ? [name.match(/3\d{3}[A-Z]?/)![0]] : []), ...marking(p.f.value, L * 0.7, H * 0.4, 1)], l: L * 0.72, w: H * 0.6, y: H * 0.5, z: D / 2, on: body }); legs(p, T, 0.4, { fill: 0.55 }); return
  }
  const hb = H * (smd ? 0.68 : 0.8), r = s * (cap ? 0.38 : 0.36); k.slab(body, corner(L, D, s * (cap ? 0.18 : 0.06)), 0.02, hb, { top: 0.06 }); k.cyl(cap || smd ? P.brass : P.white, r, H - hb + 0.02, 0, hb - 0.02, 0, Math.min(0.12, (H - hb) * 0.4), 32)
  k.at(0, 0, 0, 35).box(P.hole, r * 1.5, 0.008, Math.max(0.12, r * 0.24), 0, H - 0.005); if (!cap) k.at(0, 0, 0, 35).box(P.hole, Math.max(0.12, r * 0.24), 0.008, r * 1.1, 0, H - 0.005)
  legs(p, T, 0.4, { fill: 0.6 }); leads(p, { form: 'flat', y: 0.18, t: 0.14 })
}

// ---------- Batterien ----------

const CELLS: [number, number, number][] = [[11.5, 10.4, 44.5], [15.5, 14.3, 50.5], [19.5, 18.4, 65.2], [18, 16.8, 34.5], [22.5, 21.2, 70.2], [27, 26, 50], [35, 33, 61.5]]
export function battery(p: Part): void {
  const { pk, H, T, name } = p
  if (pk.style === 'cell') {
    // offener Halter: Wanne mit Stirnwänden und Kontaktfedern, Rundzellen eingelegt
    const v = facing(p, p.L >= p.D ? 270 : 0), { k, L, D } = v, [, d0, len0] = CELLS.reduce((a, b) => Math.abs(b[0] - H) < Math.abs(a[0] - H) ? b : a), base = 1.2, n = Math.max(1, Math.round(D / (d0 + 1.6))), d = Math.min(d0, H - base, D / n * 0.98), len = Math.min(len0, L - 3.5), li = d > 16 && d < 24
    k.box(P.black, L, base, D, 0, 0, 0, 0.3); for (const s of [-1, 1]) { k.box(P.black, 1.5, H * 0.82, D, s * (L / 2 - 0.75), 0, 0, 0.3); k.box(P.black, L, H * 0.34, 1, 0, 0, s * (D / 2 - 0.5), 0.2) } for (let i = 1; i < n; i++) k.box(P.black, L, H * 0.26, 0.8, 0, 0, -D / 2 + i * D / n, 0.2)
    for (let i = 0; i < n; i++) {
      const z = (i - (n - 1) / 2) * D / n, dir = i % 2 ? -1 : 1, y = H - d / 2, c = k.at(-dir * len / 2, y, z, dir > 0 ? 0 : 180).lie('x'), r = d / 2, col = paint(li ? 0x2a62b8 : 0x24262a, 'gloss')
      c.turn(P.steel, [[0, 0], [r * 0.9, 0], [r * 0.99, 0.5], [r * 0.99, 1]]); c.turn(col, [[r, 0.6], [r, len - 2.4]], 0, 0, 0, 40); c.turn(li ? P.steel : paint(0xc28a3a, 'metal'), [[r * 0.995, len - (li ? 2.6 : len * 0.24)], [r * 0.995, len - 1.6], [r * 0.9, len - 1], [r * 0.34, len - 1], [r * 0.34, len], [0, len]], 0, 0, 0, 40)
      k.text({ lines: ['+'], l: 5, w: 5, x: dir * (len / 2 - 6), y: H, z, ink: 0xffffff, bold: true, max: 5 }); k.text({ lines: ['−'], l: 5, w: 5, x: -dir * (len / 2 - 6), y: H, z, ink: 0xffffff, bold: true, max: 5 })
      // Kontakte: Blech an der Wand, am Minuspol eine Kegelfeder
      const gap = Math.max(0.2, (L - len) / 2 - 1.5)
      for (const s of [-1, 1]) { k.box(P.nickel, 0.35, d * 0.62, d * 0.5, s * (L / 2 - 1.66), y - d * 0.31, z, 0.05); if (gap < 0.5) continue; const w = k.at(s * (L / 2 - 1.8), y, z, s > 0 ? 180 : 0).lie('x'), m = s === -dir ? 4 : 0; for (let j = 0; j < m; j++) w.ring(P.nickel, d * (0.24 - j * 0.035), 0.32, 0, (gap - 0.4) * (j + 0.5) / m, 0, 22, 6); if (!m) w.cyl(P.nickel, d * 0.16, gap - 0.1, 0, 0, 0, 0.2) }
    }
    leads(p, { form: 'flat', y: 0.3, t: 0.3, k: P.nickel }); tabsOut(p); legs(p, T, 0.6, { k: P.nickel }); pegs(p, T); return
  }
  const { L, D } = p, s = Math.min(L, D), code = /(?:CR|LIR|BR|ML|MS|VL)[-_ ]?(\d{2})(\d{2})(?!\d)/.exec(name) ?? /(?:1X|_)(\d{2})(\d{2})(?!\d)/.exec(name), small = /(?:ML|MS|MT|TS)[-_ ]?([4-9])(\d{2})(?!\d)/.exec(name), dia = code ? +code[1] : small ? +small[1] + 0.8 : 0, r0 = dia > 4 && dia <= Math.max(L, D) * 1.02 ? dia / 2 : s * 0.44, typ = /(?:CR|LIR|BR|ML|MS|VL)[-_ ]?\d{3,4}/.exec(name)?.[0].replace(/[-_ ]/g, '') ?? (dia > 4 && code ? 'CR' + code[1] + code[2] : '')
  if (H > s * 1.6 || /VERTICAL/.test(name) && H > 12) {
    // Zelle steht hochkant im Schlitz
    const v = facing(p, L >= D ? 270 : 0), { k } = v, r = Math.min(r0, v.L / 2 - 0.8, (H - 0.8) / 2), t = Math.min(3.2, v.D * 0.45); for (const q of [-1, 1]) k.box(P.black, v.L, H * 0.55, (v.D - t) / 2 - 0.1, 0, 0, q * (v.D + t) / 4, 0.3); k.box(P.black, v.L, 1, v.D, 0, 0, 0, 0.2); const c = k.at(0, H - r, -t / 2).lie('z'); c.turn(P.steel, [[0, 0], [r * 0.86, 0], [r * 0.9, 0.3], [r, 0.5], [r, t - 0.15], [r - 0.15, t], [0, t]]); k.textFront({ lines: ['+', typ].filter(Boolean), l: r, w: r * 0.8, y: H - r * 0.62, z: t / 2, on: P.steel }); legs(p, T, 0.6, { k: P.nickel }); return
  }
  const holder = !(H < 3 && s < 8), shift = holder ? 0 : (Math.max(L, D) - s) / 2, away = (q: 'x' | 'z') => -Math.sign(mean(p.pins.map(a => a[q]))) || 1, k = p.k.at(L > D ? shift * away('x') : 0, 0, D > L ? shift * away('z') : 0), t = Math.min(H * 0.62, 3.2), r = Math.min(r0, s / 2 - (holder ? 0.5 : 0.02)), y0 = Math.max(holder ? 0.7 : 0.15, H - t - (holder ? 0.4 : 0.02)), top = y0 + t, quer = L >= D
  if (holder) { const rr = Math.min(s / 2, r + 1.2); k.slab(P.black, corner(L, D, Math.min(1.5, s * 0.1)), 0, Math.max(0.6, y0), { top: 0.1 }); k.slab(P.black, corner(quer ? Math.min(L, 2 * rr + 1) : D * 0 + Math.min(L, 2 * rr), quer ? D : Math.min(D, 2 * rr + 1), Math.min(1.5, s * 0.1)), y0 - 0.02, y0 + t * 0.7, { holes: [circle(Math.min(r + 0.25, s / 2 - 0.25), 44)], top: 0.15 }) }
  k.turn(P.steel, [[0, y0], [r * 0.9, y0], [r * 0.93, y0 + t * 0.25], [r, y0 + t * 0.3], [r, top - 0.2], [r - 0.2, top], [0, top]], 0, 0, 0, 52); const free = holder ? r * 0.9 : r; k.text({ lines: [...(typ ? [typ] : marking(p.f.value, free * 1.2, free * 0.5, 1)), '+ 3V'], l: free * 1.15, w: free * 0.8, y: top, on: P.steel, z: holder && quer ? r * 0.42 * (p.flip ? -1 : 1) : 0, bold: true, max: 2.8 })
  // Federbügel über der Zelle bzw. angeschweißte Fahnen
  if (holder) { const w = r * 0.42; if (quer) { k.box(P.nickel, L * 0.99, 0.3, w, 0, H - 0.32, -r * 0.35, 0.05); for (const q of [-1, 1]) k.box(P.nickel, 0.3, H - 0.1, w, q * (L / 2 - 0.16), 0, -r * 0.35, 0.05) } else { k.box(P.nickel, w, 0.3, D * 0.99, -r * 0.35, H - 0.32, 0, 0.05); for (const q of [-1, 1]) k.box(P.nickel, w, H - 0.1, 0.3, -r * 0.35, 0, q * (D / 2 - 0.16), 0.05) } }
  else for (const q of p.pins) { const a = Math.atan2(q.z, q.x), d = Math.hypot(q.x, q.z); k.at(0, 0, 0, -a * 180 / Math.PI).sheet(P.nickel, [[r * 0.3, H - 0.1], [r * 1.02, H - 0.1], [r * 1.02 + 0.3, 0.1], [Math.max(r * 1.1 + 0.4, d + Math.min(q.l, q.w) * 0.2), 0.1]], 0.16, Math.min(2.4, r * 0.8)) }
  leads(p, { form: 'flat', y: 0.25, t: 0.25, k: P.nickel, l: L - 0.4, w: D - 0.4 }); legs(p, T, 0.6, { k: P.nickel }); pegs(p, T)
}
/** breite Anschlussbleche neben dem Halter */
function tabsOut(p: Part) { for (const q of p.pins) { if (q.hole) continue; const s = sideOf(q, p.L, p.D); if (s.out > s.edge + 0.3) p.k.at(s.x((s.edge + s.out) / 2 - 0.1), 0, s.z((s.edge + s.out) / 2 - 0.1), s.deg).box(P.nickel, s.out - s.edge, 0.3, s.width * 0.86, 0, 0, 0, 0.04) } }

// ---------- Module ----------

export function module(p: Part): void {
  const { pk } = p
  if (pk.style === 'box') return powerModule(p)
  const holes = p.pins.filter(q => q.hole).length, inner = p.pins.length > 20 && p.pins.every(q => Math.abs(q.x) < p.L / 2 - 1.4 && Math.abs(q.z) < p.D / 2 - 1.4)
  if (inner && !holes) return mezzanine(p)
  if (holes > p.pins.length / 2) return plugged(p)
  castellated(p)
}
const boardPaint = (n: string) => /ESP|WROOM|WROVER|XIAO|BLACK/.test(n) ? P.pcbBlack : /PICO|RPI|RASPBERRY|COMPUTE|CM[45]|GREEN|RFM|SIM\d/.test(n) ? P.pcb : P.pcbBlue

/** Aufsteckmodul auf Platinensteckern (Compute Module): Aussehen hängt nur vom Umriss ab – zwei Footprints desselben Moduls decken sich dann */
function mezzanine(p: Part) {
  const { k, L, D, H, name } = p, t = 1.1, y = Math.max(0.9, H - 1.25 - t), v = facing(p, L >= D ? 270 : 0)
  // Stecker unter dem Modul, je Pad-Gruppe einer
  const e = edges(p.pins)
  k.box(P.black, e.x1 - e.x0 + 0.6, y, e.z1 - e.z0 - 0.4, (e.x0 + e.x1) / 2, 0, (e.z0 + e.z1) / 2, 0.1); leads(p, { form: 'flat', y: 0.12, t: 0.12, l: 0.1, w: 0.1, width: w => w * 0.7 }); if (p.ctx.twin) return
  v.k.slab(boardPaint(name), corner(v.L, v.D, Math.min(2.5, v.D * 0.06), true), y, y + t); const s = Math.min(v.L, v.D), c = v.k.at(0, y + t, 0), top = H - y - t
  c.box(P.steel, s * 0.42, top, s * 0.42, -v.L * 0.1, 0, 0, 0.3); c.box(P.epoxy, s * 0.3, top * 0.8, s * 0.24, v.L * 0.24, 0, -v.D * 0.2, 0.05); c.box(P.epoxy, s * 0.24, top * 0.8, s * 0.24, v.L * 0.24, 0, v.D * 0.2, 0.05); c.box(P.steel, s * 0.2, top, s * 0.24, -v.L * 0.37, 0, v.D * 0.14, 0.2); for (const x of [-1, 1]) for (const z of [-1, 1]) c.turn(P.gold, [[2, 0.004], [1.35, 0.004]], x * (v.L / 2 - 3.5), 0, z * (v.D / 2 - 3.5), 24)
  mark(p, H, { view: v, l: s * 0.36, w: s * 0.3, x: -v.L * 0.1, on: P.steel })
}

/** Funkmodul mit Halblochkontakten: Trägerplatine, Abschirmhaube, Antennenfläche auf der Seite ohne Anschlüsse */
function castellated(p: Part) {
  const { k, L, D, H, name } = p, t = Math.min(0.8, H * 0.28), pcb = boardPaint(name), near = (x: number, z: number) => p.pins.filter(q => (x ? Math.abs(q.x - x * L / 2) : Math.abs(q.z - z * D / 2)) < 1.6).length
  k.box(pcb, L, t, D, 0, 0, 0, 0.02)
  // Halblöcher: vergoldete Kante genau an jedem Anschluss
  for (const q of p.pins) { const s = sideOf(q, L, D); if (s.out < s.edge - 1.2) { k.box(P.gold, Math.min(q.l, 2.5), 0.03, Math.min(q.w, 2.5), q.x, 0, q.z); continue } const w = Math.min(s.width * 0.86, 1.4), c = k.at(s.x(s.edge), 0, s.z(s.edge), s.deg); c.box(P.gold, 0.9, 0.012, w, -0.44, t - 0.002); c.box(P.gold, 0.03, t, w, 0.0); c.box(P.hole, 0.02, t * 1.01, w * 0.46, 0.008, 0) }
  if (p.ctx.twin) return
  const stick = /XIAO|PICO|TEENSY|ZERO|SUPERMINI/.test(name)
  if (stick) { devBoard(p, k, t, H, true); return }
  const sides = [[-1, 0], [1, 0], [0, -1], [0, 1]].filter(([x, z]) => !near(x, z)), len = (s: number[]) => s[0] ? L : D, free = sides.filter(s => len(s) >= 14 || len(s) >= 10 && /BLE|BT|NRF|ESP|MDBT|WIFI|BM\d/.test(name)).sort((a, b) => len(b) - len(a))[0], gps = /GPS|GNSS|L76|ATGM|NEO|MAX-M/.test(name), ant = !gps && free ? Math.min(6.2, len(free) * 0.26) : 0, rim = clamp(Math.min(L, D) * 0.045, 0.35, 0.9)
  const l = L - 2 * rim - (ant && free[0] ? ant : 0), w = D - 2 * rim - (ant && free[1] ? ant : 0), x = ant ? -free[0] * ant / 2 : 0, z = ant ? -free[1] * ant / 2 : 0, r = Math.min(0.6, Math.min(l, w) * 0.05)
  // Haube: umgebördelter Rand und Deckel mit kleinen Löchern
  k.slab(P.steel, corner(l, w, r, true, x, z), t - 0.01, H, { top: 0.15 }); const hole = Math.min(l, w) > 11; if (hole) for (let i = -2; i <= 2; i++) k.cyl(P.hole, 0.28, 0.006, x + (l >= w ? i * l * 0.08 : l * 0.42), H - 0.002, z + (l >= w ? w * 0.42 : i * w * 0.08), 0, 10)
  mark(p, H, { l: l * 0.8, w: w * 0.6, x, z, on: P.steel }); dot(p, H, 2 * Math.min(l / 2 - Math.abs(x), l / 2), 2 * Math.min(w / 2 - Math.abs(z), w / 2), P.steel)
  if (ant) meander(k.at(free[0] * (L / 2 - ant / 2), t, free[1] * (D / 2 - ant / 2), free[0] ? 90 : 0), (free[0] ? D : L) - 1.2, ant - 1)
}
/** Leiterbahn-Antenne: Mäander l × w */
function meander(k: Kit, l: number, w: number) {
  const n = Math.max(4, Math.round(l / 2.4)), dx = l / n, b = Math.min(0.5, dx * 0.24); for (let i = 0; i < n; i++) { const x = -l / 2 + (i + 0.5) * dx; k.box(P.gold, dx + b, 0.01, b, x, -0.002, (i % 2 ? 1 : -1) * (w / 2 - b / 2)); if (i) k.box(P.gold, b, 0.01, w, x - dx / 2, -0.002) } k.box(P.gold, b, 0.01, w, -l / 2, -0.002)
}

/** Entwicklungsplatinen mit USB-Buchse */
const hasUsb = (name: string) => /NANO|D1_?MINI|DEVKIT|WEMOS|NODEMCU|XIAO|PICO|ZERO|SUPERMINI|TEENSY|FEATHER|ESP32|RP2040/.test(name)
/** Entwicklungsplatine: Abschirmhaube oder Chip in der Mitte, USB-Buchse an der Stirnseite neben Anschluss 1 */
function devBoard(p: Part, k: Kit, y: number, H: number, one1 = true) {
  const { L, D, name } = p, v = facing(p, L >= D ? 270 : 0), g = v.turn ? k.at(0, 0, 0, v.turn) : k, W = v.L, B = v.D, one = v.pins.find(isPin1), far = /NANO|D1_?MINI|DEVKIT|WEMOS|NODEMCU/.test(name), s = ((one?.x ?? -1) < 0 ? -1 : 1) * (far ? -1 : 1), knows = hasUsb(name), h = H - y, chip = Math.min(W * 0.3, B * 0.62, 15); void one1
  if (knows) { const uh = Math.min(3.2, h), c = uh < 2.9 || /XIAO|C3|S3|ZERO|SUPERMINI/.test(name) ? 8.9 : 7.6, d = Math.min(7.3, W * 0.3); g.at(s * (W / 2 - d / 2), y, 0, s > 0 ? 90 : -90).front(P.steel, corner(c, uh, uh * 0.42, true, 0, uh / 2), -d / 2, d / 2, { holes: [corner(c - 0.6, uh - 0.6, uh * 0.32, true, 0, uh / 2)] }).front(P.black, corner(c - 0.6, uh - 0.6, uh * 0.32, true, 0, uh / 2), -d / 2, -d / 2 + 0.4); g.box(P.black, d * 0.7, uh * 0.8, c - 0.8, s * (W / 2 - d * 0.55), y + uh * 0.1) }
  const x = -s * W * 0.14; if (/ESP|WIFI|NRF|XIAO|_W\b|WROOM/.test(name)) { g.slab(P.steel, corner(Math.min(W * 0.42, 17), Math.min(B * 0.66, 15), 0.4, true, x, 0), y, y + (knows ? Math.min(h, 2.4) : h), { top: 0.15 }); mark(p, y + (knows ? Math.min(h, 2.4) : h), { view: v, l: Math.min(W * 0.42, 17) * 0.84, w: Math.min(B * 0.66, 15) * 0.8, x, on: P.steel }) }
  else { const ch = knows ? Math.min(h, 1.2) : h; g.box(P.epoxy, chip, ch, chip, x, y, 0, 0.05); mark(p, y + ch, { view: v, l: chip * 0.8, w: chip * 0.8, x }) }
  for (const [a, b, l, w, m] of [[0.12, 0.26, 3, 1.6, P.mlcc], [0.12, -0.26, 3, 1.6, P.mlcc], [-0.36, 0.24, 3.6, 3.6, P.black], [-0.36, -0.26, 2, 1.2, P.film]] as [number, number, number, number, Paint][]) if (B > 12) g.box(m, l, Math.min(h * 0.5, 1.2), w, x + a * W * -s, y, b * B, 0.05)
}
/** Modul auf Stiftleisten */
function plugged(p: Part) {
  // die höchsten Teile auf dem Modul reichen bis zur Bauhöhe, der Rest ist Abstand auf den Leisten
  const { k, L, D, H, name, T } = p, t = 1.2, base = clamp(H - t - (hasUsb(name) ? 3.2 : 2.4), Math.min(1, H * 0.2), 9), holes = p.pins.filter(q => q.hole)
  for (const q of holes) { const s = Math.min(2.54, (p.pk.pitch ?? 2.54)); k.box(P.black, s, base, s, q.hole!.x, 0, q.hole!.z, 0.12); k.box(P.gold, 0.6, base + t + 0.5 + T + 1.3, 0.6, q.hole!.x, -T - 1.3, q.hole!.z, 0.05); joint(p, q, T, 0.35) }
  if (p.ctx.twin) return
  k.slab(boardPaint(name), corner(L, D, 0.8, true), base, base + t); devBoard(p, k, base + t, H)
}
/** Leistungsmodul: Gehäuse mit Montageflanschen */
function powerModule(p: Part) {
  const { L, D, H, T } = p, v = facing(p, L >= D ? 270 : 0), { k } = v, W = v.L, B = v.D
  if (W * B < 1600) {
    // kleines Modul im DIP-Umriss: schwarzer Block mit Schraubkerben an den Enden
    const r = Math.min(1.8, B * 0.08), y0 = 0.6; k.slab(P.epoxy, [{ x: -W / 2, y: -B / 2 }, { x: W / 2, y: -B / 2 }, { x: W / 2, y: -r }, ...arc(r, 270, 90, 8, W / 2 - r * 0.6, 0), { x: W / 2, y: r }, { x: W / 2, y: B / 2 }, { x: -W / 2, y: B / 2 }, { x: -W / 2, y: r }, ...arc(r, 90, -90, 8, -W / 2 + r * 0.6, 0), { x: -W / 2, y: -r }], y0, H, { top: 0.4 }); mark(p, H, { view: v, l: W * 0.6, w: B * 0.4, max: 4 }); legs(p, T, 1); return
  }
  k.box(P.steel, W, Math.min(2.5, H * 0.2), B, 0, 0.3, 0, 0.2); k.slab(P.white, corner(W * 0.9, B * 0.96, 2), Math.min(2.5, H * 0.2), H, { top: 0.6 }); for (const s of [-1, 1]) k.cyl(P.hole, Math.min(2.6, B * 0.09), 0.02, s * W * 0.472, Math.min(2.5, H * 0.2) + 0.29, 0); mark(p, H, { view: v, l: W * 0.6, w: B * 0.4, on: P.white, bold: true, max: 5 }); legs(p, T, 0.6)
}

// ---------- mechanische Teile ----------

export function mech(p: Part): void {
  const { k, L, D, H, T, pk, name } = p, s = Math.min(L, D), bore = p.pins[0]?.hole ?? p.pegs[0], hole = bore ? Math.min(bore.l, bore.w) : s * 0.5
  if (pk.style === 'standoff') {
    if (pk.flat) { const v = facing(p, L >= D ? 270 : 0); v.k.at(-v.L / 2, H / 2, 0).lie('x').slab(P.nickel, circle(Math.min(v.D, H) / 2, 6), 0, v.L, { top: 0.2, bottom: 0.2 }); return }
    const r = s / 2, m = +(/M(\d(?:\.\d)?)/.exec(name)?.[1] ?? 0) || hole * 0.7, ri = clamp(m / 2, 0.4, r * 0.72), ext = /EXTERNAL|AUSSENGEW/.test(name), hex = /HEX|SECHSKANT/.test(name) || H > 9 && s > 4.4 && /SPACER|STANDOFF/.test(name), low = /REVERSE/.test(name) || H <= 1.1, body = low ? H : ext ? H - 6 : H
    const rb = low ? r : Math.max(ri + 0.55, r * 0.86), fl = Math.min(0.5, body * 0.3)
    if (hex) { k.slab(P.nickel, circle(r, 6), 0, body, { holes: ext ? [] : [circle(ri, 20)], top: 0.2 }) } else k.turn(P.nickel, [[ri, 0], [r, 0], [r, fl], [rb, fl], [rb, body - 0.12], [rb - 0.12, body], [ri + 0.15, body], [ri, body - 0.15], ...(ext ? [] : [[ri, 0] as [number, number]])], 0, 0, 0, 36)
    if (ext) { k.cyl(P.nickel, ri, 6.1, 0, body - 0.1, 0, 0.3); for (let i = 0; i < 9; i++) k.ring(P.nickel, ri, ri * 0.09, 0, body + 0.5 + i * 0.6, 0, 20, 5) } else { for (let i = 0; i < Math.min(12, Math.floor(body / 0.5) - 1); i++) k.ring(P.nickel, ri, ri * 0.07, 0, body - 0.5 - i * 0.5, 0, 20, 5) }
    if (bore && T > 0) k.turn(P.solder, [[Math.min(hole / 2 - 0.05, r * 0.95), -Math.min(T, 1.4)], [Math.min(hole / 2 - 0.05, r * 0.95), 0.02]], 0, 0, 0, 28); return
  }
  if (pk.style === 'screw') {
    // Kopfschraube mit Innensechskant; Mutter als Sechskant mit Gewindeloch
    const nut = /NUT|MUTTER|螺母/.test(name.toUpperCase()), r = s / 2; if (nut) { k.slab(P.nickel, circle(r, 6), 0, H, { holes: [circle(r * 0.52, 20)], top: 0.15, bottom: 0.15 }); return }
    const h0 = Math.min(0.5, H * 0.2); k.cyl(P.nickel, r, h0, 0, 0, 0, 0.1, 36); k.slab(P.steel, circle(r * 0.88, 36), h0 - 0.01, H, { holes: [circle(r * 0.44, 6)], top: Math.min(0.35, H * 0.18) }); k.slab(P.hole, circle(r * 0.44, 6), h0, H * 0.45); return
  }
  if (pk.style === 'loop') {
    const v = facing(p, L >= D ? 270 : 0), W = v.L, two = p.pins.length >= 2 && W > 1.6, r = clamp(Math.min(W, H) * 0.09, 0.2, 0.6), bead = /KEYSTONE_?50|500\d|501\d/.test(name) && !/501[569]/.test(name)
    if (/S1751|RCU|SMD/.test(name) || p.pins.every(q => !q.hole)) { const w = v.D * 0.98; v.k.sheet(P.tin, [[-W / 2, 0.1], [-W * 0.3, 0.1], [-W * 0.24, H - 0.1], [W * 0.24, H - 0.1], [W * 0.3, 0.1], [W / 2, 0.1]], 0.2, w); return }
    const x = two ? Math.abs(v.pins[0].hole?.x ?? v.pins[0].x) : 0, z = v.pins[0]?.hole?.z ?? 0; if (two) { v.k.wire(P.tin, [[-x, -T - 1.1, z], [-x, H - r, z], [x, H - r, z], [x, -T - 1.1, z]], r, Math.min(x * 0.9, H * 0.6), 8); for (const q of v.pins) if (q.hole) joint(v, q, T, r); if (W > 2 * x + 1) return; return }
    // Drahtöse auf einem Stift, bei den Ösen von Keystone mit farbiger Perle
    const R = Math.min(W / 2 - r, H * 0.3), yc = H - R - r, col = /RED|ROT|5000|5005|5010/.test(name) ? P.red : /BLACK|5001|5006|5011/.test(name) ? P.black : /WHITE|5002|5007|5012/.test(name) ? P.white : /YELLOW|5004|5009|5014/.test(name) ? P.yellow : P.red
    v.k.at(0, yc, 0).lie('z').ring(P.tin, R, r, 0, 0, 0, 28, 8); v.k.cyl(P.tin, r, yc - R + r + T + 1.1, 0, -T - 1.1, 0, 0, 8); if (bead) v.k.turn(col, [[r, 0.1], [W * 0.42, 0.1], [W / 2, 0.5], [W / 2, yc - R - 0.4], [W * 0.42, yc - R], [r, yc - R]], 0, 0, 0, 24); if (v.pins[0]?.hole) joint(v, v.pins[0], T, r); return
  }
  if (pk.style === 'heatsink') {
    const v = facing(p, L >= D ? 270 : 0), W = v.L, B = v.D, al = paint(0x24262a, 'brushed'), g = v.k, n = clamp(Math.round(W / 4.6), 3, 26), t = clamp(W / n * 0.24, 0.7, 1.8)
    if (H < Math.min(W, B) * 0.95 && B > 20) { const b = Math.min(4, H * 0.18); g.box(al, W, b, B, 0, 0.2, 0, 0.1); const m = clamp(Math.round(B / 5), 3, 24); for (let i = 0; i < m; i++) g.box(al, W, H - b, t, 0, b, (i - (m - 1) / 2) * (B - t) / (m - 1), 0.1) }
    else { const w = Math.min(2.4, B * 0.22), y0 = Math.min(0.6, H * 0.03); g.box(al, W, H - y0, w, 0, y0, 0, 0.1); for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * (W - t) / (n - 1), mid = Math.abs(x) < W * 0.17; for (const q of [-1, 1]) if (!(mid && q > 0)) g.box(al, t, H - y0, (B - w) / 2, x, y0, q * (B + w) / 4, 0.08) } }
    legs(p, T, 0.4, { k: P.tin }); return
  }
  if (pk.style === 'shield') {
    // Schirmrahmen: Seitenwände mit umgelegtem Rand; die Mitte bleibt offen, damit die Teile darunter zu sehen sind
    const t = 0.25, rim = clamp(s * 0.05, 0.8, 2.2), h = H; for (const q of [-1, 1]) { k.box(P.steel, L, h, t, 0, 0, q * (D - t) / 2, 0.03); k.box(P.steel, t, h, D, q * (L - t) / 2, 0, 0, 0.03) }
    k.slab(P.steel, corner(L, D, 0.5, true), h - 0.2, h, { holes: [corner(L - 2 * rim, D - 2 * rim, 1.2, true)] })
    for (let i = 1; i * 6 < L; i++) for (const q of [-1, 1]) k.cyl(P.nickel, 0.5, 0.05, -L / 2 + i * 6, h * 0.5, q * (D / 2 - 0.02)); legs(p, T, 0.4, { k: P.steel }); return
  }
  k.box(P.nickel, L, H, D, 0, 0, 0, 0.2); legs(p, T, 0.4)
}

// ---------- unbekannt, Körper aus der Datei ----------

export function generic(p: Part): void {
  const { L, D, H, k } = p
  k.mold(P.epoxy, L, D, 0.05, H, 0, 0, 0.08); leads(p, { y: H * 0.4 }); legs(p, p.T, 0.4); if (Math.min(L, D) >= 1.2) mark(p, H); dot(p, H, L - 0.2, D - 0.2)
}

/** Körper aus der Quelldatei: aufgezogene Umrisse mit ihrer Farbe. pts liegen im Bauteilsystem, z zählt von der Platinenseite weg. */
export function solids(root: Kit, list: SolidBody[], fallback: number): void {
  for (const s of list) {
    if (s.pts.length < 3 || s.z1 - s.z0 < 0.02) continue
    const m = /^#?([0-9a-f]{6})$/i.exec(s.color ?? ''), c = m ? parseInt(m[1], 16) : fallback, [r, g, b] = [c >> 16 & 255, c >> 8 & 255, c & 255], metal = Math.max(r, g, b) - Math.min(r, g, b) < 14 && Math.max(r, g, b) > 150
    const pts: Vec2[] = s.pts.filter((q, i, a) => { const n = a[(i + 1) % a.length]; return Math.hypot(q.x - n.x, q.y - n.y) > 1e-4 }), size = Math.min(Math.max(...pts.map(q => q.x)) - Math.min(...pts.map(q => q.x)), Math.max(...pts.map(q => q.y)) - Math.min(...pts.map(q => q.y)), s.z1 - s.z0)
    root.slab(paint(c, (s.opacity ?? 1) < 0.9 ? 'lens' : metal ? 'brushed' : 'satin'), pts, s.z0, s.z1, { top: Math.min(0.12, size * 0.05) })
  }
}
