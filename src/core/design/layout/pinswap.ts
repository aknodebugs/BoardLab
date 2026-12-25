// Signale am Controller nach der Lage der Bauteile vergeben: Zwei Signale tauschen den Pin oder ein Signal wandert auf einen
// freien, wenn sich dadurch weniger Leitungen kreuzen und die Wege kürzer werden. Erlaubt sind nur Pins aus der freien Liste
// des Controllers, die können, was das Signal braucht (Analogeingang, PWM, UART …) – feste Pins bleiben unberührt.
import type { Board, Vec2 } from '../../model'
import { isGround } from '../../netNames'

export interface PinSignal { signal: string; pin: string; /** darf dieser Pin das Signal führen? */ can: (pin: string) => boolean }
export interface PinSwap { pins: Record<string, string>; before: number; after: number; crossBefore: number; crossAfter: number; moved: string[] }
interface Line { a: Vec2; b: Vec2; net: number }

const cross = (p: Line, q: Line) => {
  const s = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  return p.net !== q.net && s(p.a, p.b, q.a) * s(p.a, p.b, q.b) < 0 && s(q.a, q.b, p.a) * s(q.a, q.b, p.b) < 0
}
const octile = (a: Vec2, b: Vec2) => { const x = Math.abs(a.x - b.x), y = Math.abs(a.y - b.y); return Math.max(x, y) + 0.414 * Math.min(x, y) }

/** Belegung verbessern; null = kein klarer Gewinn (mindestens 12 % Kosten) oder nichts zu tauschen. */
export function swapPins(board: Board, mcu: number, signals: PinSignal[], free: string[], rules: { /** Verstöße einer Belegung (Signal → Pin); mehr als am Anfang sind nicht erlaubt */ bad?: (pins: Record<string, string>) => number; /** Belegungen, die nur als Ganzes wechseln (TX/RX, SPI …) */ sets?: Record<string, string>[] } = {}): PinSwap | null {
  const u = board.footprints[mcu]
  if (!u || signals.length < 1) return null
  const padOf = new Map<string, Vec2>()
  for (const pin of new Set([...free, ...signals.map(s => s.pin)])) { const p = u.pads.find(q => q.pin === pin || (q.pin ?? '').split('/').includes(pin)) ?? u.pads.find(q => q.num === pin); if (p) padOf.set(pin, p.at) }
  const act = signals.filter(s => padOf.has(s.pin)).map(s => {
    const net = u.pads.find(q => q.at === padOf.get(s.pin))?.net ?? 0
    return { s, net, to: net > 0 ? board.footprints.flatMap((f, i) => i === mcu ? [] : f.pads.filter(p => p.net === net && p.type !== 'np_thru').map(p => p.at)) : [] }
  }).filter(x => x.net > 0 && x.to.length)
  if (!act.length) return null
  const nets = new Set(act.map(a => a.net))
  // alles Übrige (ohne Masse) bleibt, wie es ist: kleinster Spannbaum je Netz
  const rest: Line[] = [], by = new Map<number, Vec2[]>()
  for (const f of board.footprints) for (const p of f.pads) if (p.net > 0 && !nets.has(p.net) && !isGround(board.nets[p.net])) (by.get(p.net) ?? by.set(p.net, []).get(p.net)!).push(p.at)
  for (const [net, ps] of by) {
    const done = ps.map((_, i) => !i), d = ps.map(p => octile(p, ps[0])), par = ps.map(() => 0)
    for (let k = 1; k < ps.length; k++) { let m = -1; for (let i = 0; i < ps.length; i++) if (!done[i] && (m < 0 || d[i] < d[m])) m = i; done[m] = true; if (d[m] > 0.5) rest.push({ a: ps[par[m]], b: ps[m], net }); for (let i = 0; i < ps.length; i++) if (!done[i]) { const v = octile(ps[i], ps[m]); if (v < d[i]) { d[i] = v; par[i] = m } } }
  }
  const xs = u.pads.map(p => p.at.x), ys = u.pads.map(p => p.at.y), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  const line = (k: number, pin: string): Line => { const p = padOf.get(pin)!, a = act[k]; let t = a.to[0]; for (const q of a.to) if (octile(p, q) < octile(p, t)) t = q; return { a: p, b: t, net: a.net } }
  /** Länge der Strecke unter dem Baustein selbst */
  const under = (l: Line) => {
    let n = 0
    for (let i = 1; i < 20; i++) { const x = l.a.x + (l.b.x - l.a.x) * i / 20, y = l.a.y + (l.b.y - l.a.y) * i / 20; if (x > box[0] + 0.8 && x < box[2] - 0.8 && y > box[1] + 0.8 && y < box[3] - 0.8) n++ }
    return n / 20 * Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y)
  }
  const score = (pins: string[]) => {
    const ls = pins.map((p, k) => line(k, p))
    let c = 0, x = 0
    ls.forEach((l, i) => { c += octile(l.a, l.b) + 0.8 * under(l); for (const r of rest) if (cross(l, r)) x++; for (let j = i + 1; j < ls.length; j++) if (cross(l, ls[j])) x++ })
    return { c: c + 5 * x, x }
  }
  const pins = act.map(a => a.s.pin), start = score(pins), still = Object.fromEntries(signals.map(s => [s.signal, s.pin]))
  const bad = (t: string[]) => rules.bad?.({ ...still, ...Object.fromEntries(act.map((a, k) => [a.s.signal, t[k]])) }) ?? 0, bad0 = bad(pins)
  const sets = (rules.sets ?? []).map(o => Object.entries(o).map(([s, p]) => [act.findIndex(a => a.s.signal === s), p] as const)).filter(l => l.every(([k, p]) => k >= 0 && padOf.has(p)))
  let cur = start
  for (let round = 0; round < 12; round++) {
    let best: { pins: string[]; s: typeof cur } | null = null
    for (let i = 0; i < pins.length; i++) {
      for (const p of free) {
        if (!padOf.has(p) || p === pins[i] || !act[i].s.can(p)) continue
        const j = pins.indexOf(p)
        // ein Pin, den ein nicht betrachtetes Signal belegt, bleibt tabu
        if (j < 0 && signals.some(s => s.pin === p && !act.some(a => a.s === s))) continue
        if (j >= 0 && !act[j].s.can(pins[i])) continue
        const t = pins.slice(); t[i] = p; if (j >= 0) t[j] = pins[i]
        const s = score(t)
        if (s.c < (best?.s.c ?? cur.c) - 0.3 && bad(t) <= bad0) best = { pins: t, s }
      }
    }
    // ganze Gruppe auf eine andere Einheit: Wer dort steht, bekommt einen der frei werdenden Pins
    for (const l of sets) {
      const t = pins.slice(), left = l.map(([k]) => pins[k]).filter(p => !l.some(x => x[1] === p)), out = pins.flatMap((p, k) => l.some(x => x[1] === p) && !l.some(x => x[0] === k) ? [k] : [])
      if (!left.length || l.some(([, p]) => signals.some(s => s.pin === p && !act.some(a => a.s === s)))) continue
      for (const [k, p] of l) t[k] = p
      if (!out.every(k => { const i = left.findIndex(p => act[k].s.can(p)); if (i < 0) return false; t[k] = left.splice(i, 1)[0]; return true })) continue
      const s = score(t)
      if (s.c < (best?.s.c ?? cur.c) - 0.3 && bad(t) <= bad0) best = { pins: t, s }
    }
    if (!best) break
    best.pins.forEach((p, k) => { pins[k] = p }); cur = best.s
  }
  const moved = act.filter((a, k) => a.s.pin !== pins[k]).map(a => a.s.signal)
  if (!moved.length || cur.c > start.c * 0.88 || cur.x > start.x) return null
  return { pins: Object.fromEntries(act.map((a, k) => [a.s.signal, pins[k]])), before: start.c, after: cur.c, crossBefore: start.x, crossAfter: cur.x, moved }
}
