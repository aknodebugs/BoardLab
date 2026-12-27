// Schrift neben den Öffnungen und Lüftungsschlitze: sucht freie Plätze auf den Gehäuseflächen.
import type { Board, Footprint, Vec2 } from '../model'
import { classify } from '../packages'
import { isGround, netLeaf } from '../netNames'
import { textStrokes } from '../export/strokeFont'
import { distToLoop, pointInPoly } from '../geom'
import { FANS } from './tables'
import { lageOf } from './heat'
import { lipBand, lipHeight, type Derived, type Opening } from './derive'
import type { FaceFrame } from './build'
import { usbType, type OpeningMark } from './fit'
import type { CaseFace, CaseSettings, CaseVent } from './types'

/** Gedrehtes Rechteck auf einer Fläche (Flächenkoordinaten u, v) */
interface Box { u: number; v: number; hu: number; hv: number }
const hit = (a: Box, b: Box, gap: number) => Math.abs(a.u - b.u) < a.hu + b.hu + gap && Math.abs(a.v - b.v) < a.hv + b.hv + gap
const quarter = (rot: number) => Math.round(rot / 90) % 2 !== 0
/** Strichbreite der Schrift: mindestens zwei Linien der 0,4-mm-Düse */
export const penOf = (size: number) => Math.max(0.9, size * 0.14)

const sizes = new Map<string, { w: number; h: number }>()
/** Ausdehnung eines waagrechten Textes samt Strichbreite */
export function textExtent(text: string, size: number): { w: number; h: number } {
  const key = `${size}|${text}`, had = sizes.get(key)
  if (had) return had
  const st = textStrokes({ layer: 'F.SilkS', text, at: { x: 0, y: 0 }, rot: 0, size, thickness: penOf(size), mirror: false, justify: 'center' })
  let hw = 0, hh = 0
  for (const l of st.lines) for (const p of l) { hw = Math.max(hw, Math.abs(p.x)); hh = Math.max(hh, Math.abs(p.y)) }
  const r = { w: 2 * hw + st.width, h: 2 * hh + st.width }
  if (sizes.size > 500) sizes.clear()
  sizes.set(key, r)
  return r
}

/** Sagt der Wert einem Menschen etwas? Bestellnummern, Bauformen und Zählnamen nicht. */
const plain = (v: string) => { const t = v.trim(); return t.length >= 2 && t.length <= 14 && !/\d{3,}|_\d+x\d+|^conn|^SW_|^~$|EasyEDA/i.test(t) && !/^[A-Z]{2,}[-\d][A-Z\d.-]{5,}$/.test(t) && /[A-Za-zÄÖÜäöü]/.test(t) }
/** Netzname ohne Blattpfad; automatisch vergebene Namen sagen nichts */
const net = (n: string) => { const l = netLeaf(n).replace(/^~\{?|\}$/g, ''); return !l || /^(NET-|UNCONNECTED|\$|N\d+$|NC$)/.test(l) ? '' : l }
/** Bezeichner, die mehr sagen als eine Nummer (I2C2, Solarpower1), gegenüber J3, SW1, LED2 */
const tellingRef = (r: string) => r.length > 2 && r.length <= 14 && !/^(J|P|K|X|CN|CON|CONN|XT|XP|XS|SW|S|KEY|BTN|D|LED|USB|RJ|DC|H|HDR|JP|TB|T|U|Q|BAT|BT|SCREW|CARD|SD)[_-]?\d*$/i.test(r)

/** Kurzer Name für die Schrift am Gehäuse; bei Klemmen einer je Pol */
export function openingTexts(board: Board, f: Footprint, o: Opening, own?: string): string[] {
  if (own !== undefined) return [own.trim()]
  const pk = classify(f), nets = [...new Set(f.pads.map(p => net(board.nets[p.net] ?? '')).filter(Boolean))], live = nets.filter(n => !isGround(n)), short = live.filter(n => n.length <= 10)
  const say = (t: string) => t.replace(/_/g, ' ').trim()
  switch (o.what) {
    case 'usb': { const t = usbType(f, { hl: pk.l / 2, hw: pk.w / 2, z0: 0, z1: pk.h }); return [t === 'C' ? 'USB-C' : 'USB'] }
    case 'rj45': { const p = live.map(n => n.match(/^(WAN|LAN\d?|ETH\d?|CAN\d?|RS485|RS232|DMX)(?![A-Z])/)?.[1]).find(Boolean); return [p ?? (plain(f.value) ? say(f.value) : tellingRef(f.ref) ? say(f.ref) : 'LAN')] }
    case 'jack': return [plain(f.value) && !/^DC-/i.test(f.value) ? say(f.value) : short[0] ?? (tellingRef(f.ref) ? say(f.ref) : 'DC')]
    case 'card': return ['SD']
    case 'switch': {
      const k = live.map(n => /RST|RESET/.test(n) ? 'RESET' : /BOOT|GPIO0$/.test(n) ? 'BOOT' : '').find(Boolean)
      return [k ?? (tellingRef(f.ref) ? say(f.ref) : plain(f.value) && !/TASTER|BUTTON|SWITCH|TACT/i.test(f.value) ? say(f.value) : say(f.ref))]
    }
    case 'led': return [live.find(n => /^(STAT|STATUS|PWR|POWER|RUN|ERR|ERROR|FAULT|ALARM|CHG|CHRG|WIFI|BLE|LINK|ACT)\d?$/.test(n)) ?? (tellingRef(f.ref) ? say(f.ref) : say(f.ref))]
    case 'terminal': {
      const poles = polesOf(f, o), names = poles.map(p => p.name(board))
      if (poles.length > 1 && names.every((n, i) => n && n.length <= 8 || !n && poles[i].num)) return names.map((n, i) => n || poles[i].num)
      return [short.slice(0, 2).join('/') || say(f.ref)]
    }
    default: {
      if (plain(f.value)) return [say(f.value)]
      if (tellingRef(f.ref)) return [say(f.ref)]
      if (live.some(n => /SCL/.test(n)) && live.some(n => /SDA/.test(n))) return ['I2C']
      if (live.some(n => /SWDIO/.test(n))) return ['SWD']
      return [short.length && short.length <= 2 ? short.join('/') : say(f.ref)]
    }
  }
}
/** Pole einer Klemme längs der Wand (t = Abstand von der Öffnungsmitte), von links nach rechts gesehen */
function polesOf(f: Footprint, o: Opening): { t: number; num: string; name: (b: Board) => string }[] {
  if (!o.t) return []
  const m = new Map<number, { t: number; num: string; nets: Set<number> }>()
  for (const p of f.pads) {
    if (!p.num || p.type === 'np_thru') continue
    const t = (p.at.x - o.c.x) * o.t.x + (-p.at.y - o.c.y) * o.t.y, k = Math.round(t * 2), had = m.get(k) ?? m.get(k + 1) ?? m.get(k - 1)
    if (had) had.nets.add(p.net); else m.set(k, { t, num: p.num, nets: new Set([p.net]) })
  }
  return [...m.values()].sort((a, b) => a.t - b.t).map(x => ({ t: x.t, num: x.num, name: b => x.nets.size === 1 ? net(b.nets[[...x.nets][0]] ?? '') : '' }))
}

const boxOnTop = (o: Opening): { c: Vec2; hx: number; hy: number } => {
  if (o.d) return { c: o.c, hx: o.d / 2, hy: o.d / 2 }
  const a = (o.rot ?? 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a))
  return { c: o.c, hx: o.hl! * c + o.hw! * s, hy: o.hl! * s + o.hw! * c }
}
const ventBox = (v: CaseVent): Box => { const a = v.l / 2, b = ((v.n - 1) * v.pitch + v.w) / 2; return { u: v.u, v: v.v, hu: v.along === 'u' ? a : b, hv: v.along === 'u' ? b : a } }

/** Was auf einer Fläche schon Platz braucht: Öffnungen, Schlitze (auf Wunsch), Lüfter, eigene Texte, Deckelsäulen */
function taken(d: Derived, s: CaseSettings, face: CaseFace, f: FaceFrame, posts: { at: Vec2; r: number }[], vents: boolean): Box[] {
  const uv = (x: number, y: number, z: number) => { const p = [x - f.o[0], y - f.o[1], z - f.o[2]]; return { u: p[0] * f.u[0] + p[1] * f.u[1] + p[2] * f.u[2], v: p[0] * f.v[0] + p[1] * f.v[1] + p[2] * f.v[2] } }
  const flat = face === 'top' || face === 'bottom', out: Box[] = []
  if (flat) for (const q of posts) out.push({ ...uv(q.at.x, q.at.y, 0), v: uv(q.at.x, q.at.y, f.o[2]).v, hu: q.r, hv: q.r })
  else for (const q of posts) out.push({ ...uv(q.at.x, q.at.y, f.o[2]), v: 0, hu: q.r + 0.5, hv: 1e3 })
  for (const o of d.openings) {
    if (!o.on) continue
    if (face === 'top' && o.kind === 'top') { const b = boxOnTop(o), p = uv(b.c.x, b.c.y, f.o[2]); out.push({ u: p.u, v: p.v, hu: b.hx, hv: b.hy }) }
    // Seitenöffnung auf ihrer Wand; Halter für Kabelbinder darunter
    if (!flat && o.kind === 'side' && o.n && o.width && o.n.x * f.n[0] + o.n.y * f.n[1] > 0.9) { const p = uv(o.c.x, o.c.y, (o.z0 + o.z1) / 2); out.push({ u: p.u, v: p.v, hu: Math.max(o.width, o.pocket?.w ?? 0) / 2, hv: Math.max(o.z1 - o.z0, o.pocket?.h ?? 0) / 2 }) }
  }
  if (vents && s.ventsOn) for (const v of s.vents) if (v.face === face) out.push(ventBox(v))
  for (const c of s.cuts) if (c.face === face) out.push({ u: c.u, v: c.v, hu: c.w / 2, hv: (c.shape === 'circle' ? c.w : c.h) / 2 })
  if (s.fan?.on && s.fan.face === face) { const h = Math.max(s.fan.size, FANS[s.fan.size]?.holes ?? 0) / 2 + 0.5; out.push({ u: s.fan.u, v: s.fan.v, hu: h, hv: h }) }
  for (const t of s.texts) if (t.face === face && t.text.trim()) { const e = textExtent(t.text, t.size), q = quarter(t.rot); out.push({ u: t.u, v: t.v, hu: (q ? e.h : e.w) / 2, hv: (q ? e.w : e.h) / 2 }) }
  return out
}

/** Setzt o.marks: Schrift im Deckel neben jeder eingeschalteten Öffnung, wo Platz ist – sonst mit Grund, damit sie nicht still fehlt. */
export function placeLabels(board: Board, d: Derived, s: CaseSettings, top: FaceFrame, wall: Vec2[], posts: { at: Vec2; r: number }[]) {
  const busy = taken(d, s, 'top', top, posts, true), edge = 1.2 + (s.edge ?? 0)
  const inside = (b: Box) => [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].every(([x, y]) => { const px = top.o[0] + b.u + x * b.hu, py = top.o[1] + b.v + y * b.hv; return pointInPoly(px, py, wall) && distToLoop({ x: px, y: py }, wall) > edge })
  const free = (b: Box) => inside(b) && !busy.some(q => hit(b, q, 0.9))
  const uv = (p: Vec2) => ({ u: p.x - top.o[0], v: p.y - top.o[1] })
  const steps = [s.labels.size, s.labels.size * 0.85, Math.max(2.8, s.labels.size * 0.7)].filter((x, i, a) => i === 0 || x < a[i - 1] - 0.05)
  const mark = (text: string, size: number, rot: number, b: Box): OpeningMark => { busy.push(b); return { text, face: 'top', u: b.u, v: b.v, size, rot, ok: true } }
  const boxAt = (text: string, size: number, rot: number, u: number, v: number): Box => { const e = textExtent(text, size), q = quarter(rot); return { u, v, hu: (q ? e.h : e.w) / 2, hv: (q ? e.w : e.h) / 2 } }
  // Kanten zuerst: ihre Schrift hat nur an einer Stelle Sinn, die der Deckelöffnungen weicht aus; Taster und LEDs vor Leisten
  const rank = (o: Opening) => o.kind === 'side' ? 0 : o.what === 'switch' ? 1 : o.what === 'led' ? 2 : 3
  const list = d.openings.filter(o => o.on && o.what !== 'terminal-top' && o.what !== 'window' && o.kind !== 'bottom' && s.openings[o.key]?.text !== false).sort((a, b) => rank(a) - rank(b))
  for (const o of list) {
    const f = board.footprints.find(x => x.ref === o.ref)
    const texts = f ? openingTexts(board, f, o, s.openings[o.key]?.label) : [o.label]
    if (!texts.some(Boolean)) continue
    const missing = (why: string): OpeningMark[] => [{ text: texts.join(' '), face: 'top', u: 0, v: 0, size: s.labels.size, rot: 0, ok: false, why }]
    if (o.kind === 'side' && o.n && o.t) {
      // Schrift an der Deckelkante über der Öffnung; an den Seiten von rechts lesbar gedreht
      let out = 0
      while (out < 200 && pointInPoly(o.c.x + o.n.x * out, o.c.y + o.n.y * out, wall)) out += 0.1
      const c = uv(o.c), sideways = Math.abs(o.n.x) > 0.7
      const place = (parts: { text: string; t: number }[], size: number, rot: number): OpeningMark[] | null => {
        for (const back of [0, 1.5, 3, 5, 6.5, 8]) for (const shift of parts.length > 1 ? [0] : [0, 2, -2, 4, -4, 7, -7]) {
          const bs = parts.map(p => { const e = textExtent(p.text, size), q = quarter(rot), deep = (sideways ? (q ? e.h : e.w) : (q ? e.w : e.h)) / 2, k = out - edge - 0.1 - deep - back; return boxAt(p.text, size, rot, c.u + o.n!.x * k + o.t!.x * (p.t + shift), c.v + o.n!.y * k + o.t!.y * (p.t + shift)) })
          if (bs.every(free) && !bs.some((b, i) => bs.some((q, j) => j > i && hit(b, q, 0.4)))) return parts.map((p, i) => mark(p.text, size, rot, bs[i]))
        }
        return null
      }
      const poles = f && texts.length > 1 ? polesOf(f, o) : []
      let got: OpeningMark[] | null = null
      if (poles.length === texts.length && poles.length > 1) for (const size of steps) { for (const rot of [0, 90]) if (!(got = place(poles.map((p, i) => ({ text: texts[i], t: p.t })), size, rot))) continue; else break; if (got) break }
      const one = [...new Set(texts.filter(Boolean))].join(' ')
      if (!got) for (const size of steps) if ((got = place([{ text: one, t: 0 }], size, sideways ? 90 : 0))) break
      o.marks = got ?? missing('über der Öffnung ist kein freier Platz')
      continue
    }
    const b = boxOnTop(o), c = uv(b.c), text = texts[0]
    let got: OpeningMark | undefined
    for (const size of steps) {
      const e = textExtent(text, size), g = 1.1
      const spots: [number, number, number][] = [
        [0, 0, -(b.hy + g + e.h / 2)], [0, 0, b.hy + g + e.h / 2], [0, b.hx + g + e.w / 2, 0], [0, -(b.hx + g + e.w / 2), 0],
        [90, b.hx + g + e.h / 2, 0], [90, -(b.hx + g + e.h / 2), 0], [90, 0, -(b.hy + g + e.w / 2)], [90, 0, b.hy + g + e.w / 2]
      ]
      for (const [rot, du, dv] of spots) {
        const slide = du === 0 ? [0, 1.5, -1.5, 3, -3, 5, -5, 8, -8].filter(x => !x || Math.abs(x) < (rot ? e.h : e.w) / 2).map(x => [x, 0]) : [[0, 0], [0, 1.5], [0, -1.5]]
        for (const [a, q] of slide) { const x = boxAt(text, size, rot, c.u + du + a, c.v + dv + q); if (free(x)) { got = mark(text, size, rot, x); break } }
        if (got) break
      }
      if (got) break
    }
    o.marks = got ? [got] : missing('neben der Öffnung ist kein freier Platz')
  }
}

const dotUV = (f: FaceFrame, p: Vec2, z = f.o[2]) => { const q = [p.x - f.o[0], p.y - f.o[1], z - f.o[2]]; return { u: q[0] * f.u[0] + q[1] * f.u[1] + q[2] * f.u[2], v: q[0] * f.v[0] + q[1] * f.v[1] + q[2] * f.v[2] } }
/**
 * Schlitzvorschläge: Abluft oben, Zuluft unten – ohne Höhenunterschied gibt es kaum Luftwechsel. Auf dem Tisch über den heißen
 * Bauteilen im Deckel und unten an der nächsten Seite, bei flachen Gehäusen mit Füßen im Boden. An der Wand und auf der
 * Hutschiene liegt die hintere Kante oben: Abluft hinten, Zuluft vorn. Öffnungen, Säulen, Dome und Texte bleiben frei.
 */
export function suggestVents(d: Derived, faces: Record<CaseFace, FaceFrame>, s: CaseSettings, posts: { at: Vec2; r: number }[], blocks: { at: Vec2; r: number }[]): CaseVent[] {
  if (!d.hot.length) return []
  const L = d.levels, tot = d.hot.reduce((a, h) => a + h.power, 0)
  const c = { x: d.hot.reduce((a, h) => a + h.c.x * h.power, 0) / tot, y: d.hot.reduce((a, h) => a + h.c.y * h.power, 0) / tot }
  const half = { x: (faces.right.o[0] - faces.left.o[0]) / 2, y: (faces.back.o[1] - faces.front.o[1]) / 2 }, lage = s.heat.lage ?? lageOf(s)
  /** nächster freier Platz zum Wunschort; bei Enge kürzere und weniger Schlitze */
  const find = (id: string, face: CaseFace, want: { u: number; v: number }, n0: number, pitch: number, rows: number[]): CaseVent | undefined => {
    const f = faces[face], flat = face === 'top' || face === 'bottom', hu = (face === 'left' || face === 'right' ? half.y : half.x) - s.wall - 1, hv = flat ? half.y - s.wall - 1 : 1e3
    const busy = taken(d, s, face, f, posts, false)
    // Dome, Auflagen und Fußmulden stehen am Boden und an den Wänden
    if (face === 'bottom') for (const q of blocks) { const p = dotUV(f, q.at); busy.push({ u: p.u, v: p.v, hu: q.r, hv: q.r }) }
    if (!flat) for (const q of blocks) { const p = dotUV(f, q.at), deep = (q.at.x - f.o[0]) * f.n[0] + (q.at.y - f.o[1]) * f.n[1]; if (deep > -s.wall - q.r - 1.5) busy.push({ u: p.u, v: 0, hu: q.r, hv: 1e3 }) }
    for (const n of [n0, n0 - 1, n0 - 2].filter(x => x >= (flat ? 3 : 1))) for (const l of [14, 11, 8]) {
      let best: CaseVent | undefined, bd = Infinity
      for (const v of flat ? Array.from({ length: Math.floor(2 * hv / 2) + 1 }, (_, i) => -hv + 2 * i).concat(want.v) : rows) for (let u = -hu; u <= hu + 2; u += 2) {
        const uu = u > hu ? Math.max(-hu, Math.min(hu, want.u)) : u, x: CaseVent = { id, face, u: uu, v, n, w: 1.6, l, pitch, along: 'u', auto: true }, b = ventBox(x), dist = Math.hypot(uu - want.u, flat ? v - want.v : 0)
        if (dist < bd - 1e-6 && Math.abs(uu) + b.hu <= hu + 1e-6 && (!flat || Math.abs(v) + b.hv <= hv + 1e-6) && !busy.some(q => hit(b, q, 1.2))) { best = x; bd = dist }
      }
      if (best) return best
    }
    return undefined
  }
  // zwischen Boden und Falz bzw. über der Trennfuge
  const [bandLo, bandHi] = lipBand(L, lipHeight(s, L))
  const list = (...v: (CaseVent | undefined)[]) => v.filter((x): x is CaseVent => !!x)
  if (lage === 'wand' || lage === 'schiene') {
    // in den höheren der beiden Wandstreifen über und unter der Trennfuge, sonst in den anderen
    const strips = [[L.floorTop, bandLo + 1], [bandHi - 1, L.lidInner]].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))
    for (const [lo, hi] of strips) {
      const n = Math.min(3, Math.floor((hi - lo - 2 - 1.6) / 3.2) + 1)
      if (n < 1) continue
      const v = list(...(['back', 'front'] as const).map(face => find(`auto-${face}`, face, dotUV(faces[face], c), n, 3.2, [(lo + hi) / 2 - faces[face].o[2]])))
      if (v.length === 2) {
        // Zu- und Abluft gegenüber, wenn der Platz der einen auch auf der anderen Seite frei ist
        const flip = find('auto-front', 'front', { u: -v[0].u, v: 0 }, v[1].n, 3.2, [v[1].v])
        return [v[0], flip ?? v[1]]
      }
    }
    return []
  }
  const top = find('auto-top', 'top', dotUV(faces.top, c), 5, 3.6, [])
  // Zuluft: nächste Seitenwand mit freiem Platz, knapp über dem Boden
  const dists = ([['front', c.y - faces.front.o[1]], ['back', faces.back.o[1] - c.y], ['left', c.x - faces.left.o[0]], ['right', faces.right.o[0] - c.x]] as [CaseFace, number][]).sort((a, b) => a[1] - b[1])
  let low: CaseVent | undefined
  const rowsLow = Math.min(2, Math.floor((bandLo - L.floorTop - 2.3 - 1.6) / 3.2) + 1)
  if (rowsLow > 0) for (const [face] of dists) if ((low = find('auto-side', face, dotUV(faces[face], c), rowsLow, 3.2, [L.floorTop + 2.3 + ((rowsLow - 1) * 3.2 + 1.6) / 2 - faces[face].o[2]]))) break
  // zu flach oder überall Stecker: Zuluft durch den Boden, wenn Füße ihn vom Tisch abheben
  if (!low && (s.feet?.on || lage === 'frei')) low = find('auto-bottom', 'bottom', dotUV(faces.bottom, c), 5, 3.6, [])
  return list(top, low)
}
