// Layout-Editor: Netznamen auf Bahnen und Pads und Bauteilnamen. Alles in Bildschirmpunkten: Ein Name steht nur dort, wo er mit
// mindestens 11 px Schrift in die Bahn oder das Pad passt, und nie über einem anderen.
export interface Label { x: number; y: number; /** Drehung in rad */ a: number; text: string; size: number; kind: 'track' | 'pad' | 'num'; col?: string }
export interface TrackSeg { x0: number; y0: number; x1: number; y1: number; w: number; text: string; col?: string }
/** Pad als gedrehtes Rechteck: Mitte, Breite, Höhe, Drehung */
export interface PadBox { x: number; y: number; w: number; h: number; a: number; text: string; num?: string; col?: string; drill?: number }
export const MIN_FONT = 11, MAX_FONT = 15

/** Belegte Bildschirmstellen in Kästchen von 4 px */
export class Taken {
  private s = new Set<number>()
  private c = 4
  private cells(x: number, y: number, w: number, h: number, a: number): number[] {
    const co = Math.cos(a), si = Math.sin(a), st = this.c * 0.7, nx = Math.ceil(w / st), ny = Math.ceil(h / st), out: number[] = []
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
      const u = (i / nx - 0.5) * w, v = (j / ny - 0.5) * h
      out.push((Math.floor((x + u * co - v * si) / this.c) + 4096) * 16384 + Math.floor((y + u * si + v * co) / this.c) + 4096)
    }
    return out
  }
  /** Platz belegen, wenn er ganz frei ist */
  take(x: number, y: number, w: number, h: number, a = 0): boolean {
    const k = this.cells(x, y, Math.max(w, 1), Math.max(h, 1), a)
    for (const q of k) if (this.s.has(q)) return false
    for (const q of k) this.s.add(q)
    return true
  }
  block(x: number, y: number, w: number, h: number, a = 0) { for (const q of this.cells(x, y, Math.max(w, 1), Math.max(h, 1), a)) this.s.add(q) }
}
/** lesbare Richtung: nie auf dem Kopf, senkrecht von unten nach oben */
export const upright = (a: number) => { let r = a % Math.PI; if (r > Math.PI / 2 - 1e-6) r -= Math.PI; if (r < -Math.PI / 2 - 1e-6) r += Math.PI; return r }

/** Namen setzen: erst die Pads, dann die Bahnen (lange Bahnen etwa alle 320 px wieder) */
export function placeNames(o: { W: number; H: number; pads: PadBox[]; segs: TrackSeg[]; taken: Taken; measure(text: string, size: number): number; max?: number }): Label[] {
  const out: Label[] = [], { W, H, taken, measure } = o, max = o.max ?? 400
  const seen = (x: number, y: number) => x > -40 && y > -40 && x < W + 40 && y < H + 40
  for (const p of o.pads) {
    if (out.length >= max) break
    if (!seen(p.x, p.y) || Math.min(p.w, p.h) < MIN_FONT + 2) continue
    padNames(p)
    // auf dem Pad steht danach kein Bahnname mehr
    if (Math.min(p.w, p.h) > 16) taken.block(p.x, p.y, p.w - 8, p.h - 8, p.a)
  }
  function padNames(p: PadBox) {
    // entlang der langen Seite; Bohrungen lassen nur den Ring übrig, dort steht nichts
    const long = Math.max(p.w, p.h), short = Math.min(p.w, p.h), a = upright(p.w >= p.h ? p.a : p.a + Math.PI / 2)
    if (p.drill) { if (!p.text || (short - p.drill) / 2 < MIN_FONT + 2) return; const w = measure(p.text, MIN_FONT); const y = -(p.drill + short) / 4; const x1 = p.x - y * Math.sin(a), y1 = p.y + y * Math.cos(a); if (w <= short * 0.8 && taken.take(x1, y1, w, MIN_FONT, a)) out.push({ x: x1, y: y1, a, text: p.text, size: MIN_FONT, kind: 'pad', col: p.col }); return }
    const two = !!p.num && !!p.text && short >= 2 * MIN_FONT + 8
    const put = (text: string, dy: number, room: number, kind: 'pad' | 'num') => {
      let size = Math.min(MAX_FONT, Math.floor(room - 2)); if (size < MIN_FONT) return
      const w = measure(text, size); if (w > long - 4) size = Math.floor(size * (long - 4) / w)
      if (size < MIN_FONT) return
      // sitzt dort schon der Bezeichner des Bauteils, auf einem großen Pad darüber oder darunter
      for (const d of short > 5 * size && !dy ? [0, short * 0.25, -short * 0.25] : [dy]) {
        const x = p.x - d * Math.sin(a), y = p.y + d * Math.cos(a)
        if (taken.take(x, y, Math.min(w, long - 4), size - 1, a)) { out.push({ x, y, a, text, size, kind, col: p.col }); return }
      }
    }
    if (two) { put(p.text, short * 0.22, short * 0.46, 'pad'); put(p.num!, -short * 0.24, short * 0.42, 'num') }
    else if (p.text) put(p.text, 0, short, 'pad')
    else if (p.num) put(p.num, 0, short, 'num')
  }
  for (const s of o.segs) {
    if (out.length >= max) break
    const size = Math.min(MAX_FONT, Math.floor(s.w - 2)); if (size < MIN_FONT) continue
    const dx = s.x1 - s.x0, dy = s.y1 - s.y0, len = Math.hypot(dx, dy); if (len < 24) continue
    const w = measure(s.text, size); if (w + 10 > len) continue
    // feste Stellen auf der Bahn: Der Name wandert beim Schieben mit und springt nicht
    const n = Math.max(1, Math.min(40, Math.floor(len / 320))), a = upright(Math.atan2(dy, dx))
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n, x = s.x0 + dx * f, y = s.y0 + dy * f
      if (seen(x, y) && taken.take(x, y, w + 4, size, a)) out.push({ x, y, a, text: s.text, size, kind: 'track', col: s.col })
    }
  }
  return out
}
/** Schriftfarbe, die sich vom Kupfer abhebt */
export function inkOn(col: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(col); if (!m) return '#ffffff'
  const [r, g, b] = m.slice(1).map(h => { const v = parseInt(h, 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.053 ? '#ffffff' : '#0b1220'
}
