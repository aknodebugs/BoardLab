// Entpacker für Zstandard (RFC 8878). KiCad legt eingebettete Dateien – vor allem 3D-Modelle – seit Version 9 so gepackt
// in der Platinendatei ab. Nur Entpacken, ohne Wörterbücher; passt der Aufbau nicht, gibt es einen Fehler. Ein vertauschter
// Buchstabe im Inhalt fällt nicht auf (die angehängte Prüfsumme wird übersprungen).

const bad = (): never => { throw new Error('Die gepackten Daten (Zstandard) sind beschädigt.') }

/** Bitfolge, die von hinten nach vorn gelesen wird: Das höchste gesetzte Bit im letzten Byte ist nur die Endmarke. */
class Back {
  /** Stelle des nächsten Bits; darf unter null laufen, dann kommen Nullen */
  pos: number
  constructor(private d: Uint8Array, private from: number, to: number) {
    const last = to > from ? d[to - 1] : 0
    if (!last) bad()
    this.pos = (to - from - 1) * 8 + 31 - Math.clz32(last)
  }
  /** n Bits ansehen, ohne weiterzurücken (n ≤ 24) */
  peek(n: number): number {
    const p = this.pos - n
    let v = 0
    if (p >= 0) { const i = this.from + (p >> 3); v = (this.d[i] | this.d[i + 1] << 8 | this.d[i + 2] << 16 | this.d[i + 3] << 24) >>> (p & 7) } else for (let k = 0; k < n; k++) { const q = p + k; if (q >= 0 && this.d[this.from + (q >> 3)] >> (q & 7) & 1) v |= 1 << k }
    return v & (1 << n) - 1
  }
  read(n: number): number {
    // Offsets brauchen bis zu 31 Bits: in zwei Stücken
    if (n > 24) { const hi = this.read(n - 16); return hi * 65536 + this.read(16) }
    if (!n) return 0
    const v = this.peek(n); this.pos -= n; return v
  }
}

interface Fse { log: number; sym: Uint8Array; bits: Uint8Array; base: Uint16Array }
/** Zustandstabelle aus den Häufigkeiten (−1 = seltener als eins) */
function fseTable(freq: number[], log: number): Fse {
  const size = 1 << log, sym = new Uint8Array(size), bits = new Uint8Array(size), base = new Uint16Array(size), next = freq.map(f => f < 0 ? 1 : f)
  let high = size - 1, pos = 0
  freq.forEach((f, s) => { if (f < 0) sym[high--] = s })
  const step = (size >> 1) + (size >> 3) + 3, mask = size - 1
  freq.forEach((f, s) => { for (let i = 0; i < f; i++) { sym[pos] = s; do pos = (pos + step) & mask; while (pos > high) } })
  if (pos) bad()
  for (let i = 0; i < size; i++) { const x = next[sym[i]]++; bits[i] = log - (31 - Math.clz32(x)); base[i] = (x << bits[i]) - size }
  return { log, sym, bits, base }
}
/** Häufigkeiten einer FSE-Tabelle lesen; gibt auch die Stelle dahinter zurück */
function fseHeader(d: Uint8Array, from: number, to: number, maxLog: number, maxSym: number): { t: Fse; end: number } {
  let bit = from * 8
  const get = (n: number) => { let v = 0; for (let k = 0; k < n; k++, bit++) { if (bit >> 3 >= to) bad(); v |= (d[bit >> 3] >> (bit & 7) & 1) << k } return v }
  const log = get(4) + 5; if (log > maxLog) bad()
  let left = (1 << log) + 1, nb = log + 1, range = 1 << log
  const freq: number[] = []
  while (left > 1) {
    if (freq.length > maxSym) bad()
    // Werte unter der Schwelle brauchen ein Bit weniger
    const low = 2 * range - 1 - left
    let v = get(nb - 1)
    if (v >= low) { v |= get(1) << nb - 1; if (v >= range) v -= low }
    const f = v - 1
    left -= Math.abs(f); freq.push(f)
    if (f === 0) for (;;) { const z = get(2); for (let k = 0; k < z; k++) freq.push(0); if (z < 3) break }
    while (left < range) { nb--; range >>= 1 }
  }
  if (left !== 1 || freq.length > maxSym + 1) bad()
  return { t: fseTable(freq, log), end: bit + 7 >> 3 }
}

interface Huff { log: number; sym: Uint8Array; len: Uint8Array }
function huffTable(w: number[]): Huff {
  let sum = 0; for (const x of w) if (x) sum += 1 << x - 1
  if (!sum) bad()
  const log = 32 - Math.clz32(sum), rest = (1 << log) - sum
  if (log > 11 || rest & rest - 1) bad()
  const all = [...w, 32 - Math.clz32(rest)], size = 1 << log, sym = new Uint8Array(size), len = new Uint8Array(size)
  let at = 0
  for (let k = 1; k <= log; k++) all.forEach((x, s) => { if (x !== k) return; const n = 1 << k - 1; sym.fill(s, at, at + n); len.fill(log + 1 - k, at, at + n); at += n })
  if (at !== size) bad()
  return { log, sym, len }
}
function huffHeader(d: Uint8Array, from: number, to: number): { t: Huff; end: number } {
  const h = d[from], w: number[] = []
  if (h >= 128) {
    const n = h - 127, end = from + 1 + (n + 1 >> 1); if (end > to) bad()
    for (let i = 0; i < n; i++) { const b = d[from + 1 + (i >> 1)]; w.push(i & 1 ? b & 15 : b >> 4) }
    return { t: huffTable(w), end }
  }
  const end = from + 1 + h; if (end > to || !h) bad()
  const { t, end: s0 } = fseHeader(d, from + 1, end, 6, 255), b = new Back(d, s0, end)
  // zwei Zustände im Wechsel, bis die Bits aufgebraucht sind
  let s1 = b.read(t.log), s2 = b.read(t.log)
  for (;;) {
    if (w.length > 254) bad()
    w.push(t.sym[s1]); if (b.pos < t.bits[s1]) { w.push(t.sym[s2]); break } s1 = t.base[s1] + b.read(t.bits[s1])
    w.push(t.sym[s2]); if (b.pos < t.bits[s2]) { w.push(t.sym[s1]); break } s2 = t.base[s2] + b.read(t.bits[s2])
  }
  return { t: huffTable(w), end }
}

const pairs = (list: [number, number][], n: number) => { const out: [number, number][] = []; let v = 0; for (const [bits, k] of list) for (let i = 0; i < k; i++) { out.push([v, bits]); v += 2 ** bits } return out.slice(0, n) }
/** Längencodes: Grundwert und Zahl der Zusatzbits */
const LL = [...pairs([[0, 16], [1, 4], [2, 2], [3, 2], [4, 1]], 25), [64, 6], [128, 7], [256, 8], [512, 9], [1024, 10], [2048, 11], [4096, 12], [8192, 13], [16384, 14], [32768, 15], [65536, 16]] as [number, number][]
const ML = [...pairs([[0, 32], [1, 4], [2, 2], [3, 2], [4, 2]], 42), [96, 5], [128, 7], [256, 8], [512, 9], [1024, 10], [2048, 11], [4096, 12], [8192, 13], [16384, 14], [32768, 15], [65536, 16]].map(([v, b]) => [v + 3, b]) as [number, number][]
const LL_STD = [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1]
const ML_STD = [1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1]
const OF_STD = [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1]

/** Zstandard-Daten entpacken; `max` begrenzt die Größe des Ergebnisses. */
export function unzstd(d: Uint8Array, max = 512 * 1024 * 1024): Uint8Array {
  let out = new Uint8Array(Math.min(max, Math.max(1024, d.length * 4))), n = 0, p = 0
  const room = (k: number) => { if (n + k > max) throw new Error('Die gepackten Daten (Zstandard) sind zu groß.'); if (n + k > out.length) { const b = new Uint8Array(Math.min(max, Math.max(2 * out.length, n + k))); b.set(out.subarray(0, n)); out = b } }
  const le = (at: number, k: number) => { if (at + k > d.length) bad(); let v = 0; for (let i = k - 1; i >= 0; i--) v = v * 256 + d[at + i]; return v }

  while (p < d.length) {
    const magic = le(p, 4); p += 4
    if (magic >= 0x184d2a50 && magic <= 0x184d2a5f) { p += 4 + le(p, 4); continue } // überspringbarer Abschnitt
    if (magic !== 0xfd2fb528) bad()
    const desc = le(p++, 1), single = desc >> 5 & 1, sizeFlag = desc >> 6, dict = [0, 1, 2, 4][desc & 3]
    if (desc & 8) bad()
    if (!single) p++
    if (dict && le(p, dict)) throw new Error('Die gepackten Daten (Zstandard) brauchen ein Wörterbuch, das fehlt.')
    p += dict
    const sizeBytes = sizeFlag ? 1 << sizeFlag : single, want = sizeBytes ? le(p, sizeBytes) + (sizeBytes === 2 ? 256 : 0) : -1
    p += sizeBytes
    const start = n
    let huff: Huff | null = null, tl: Fse | null = null, to: Fse | null = null, tm: Fse | null = null
    const rep = [1, 4, 8]
    for (let last = false; !last;) {
      const bh = le(p, 3); p += 3; last = !!(bh & 1)
      const kind = bh >> 1 & 3, size = bh >> 3
      if (kind === 0) { if (p + size > d.length) bad(); room(size); out.set(d.subarray(p, p + size), n); n += size; p += size; continue }
      if (kind === 1) { room(size); out.fill(le(p, 1), n, n + size); n += size; p++; continue }
      if (kind === 3 || p + size > d.length || !size) bad()
      const end = p + size
      // ---------- Literale ----------
      const b0 = d[p], lt = b0 & 3, sf = b0 >> 2 & 3
      let lit: Uint8Array
      if (lt < 2) {
        const hb = sf === 1 ? 2 : sf === 3 ? 3 : 1, k = hb === 1 ? b0 >> 3 : le(p, hb) >> 4; p += hb
        if (lt === 0) { if (p + k > end) bad(); lit = d.subarray(p, p + k); p += k } else { lit = new Uint8Array(k).fill(d[p++]) }
      } else {
        const hb = sf === 2 ? 4 : sf === 3 ? 5 : 3, nb = sf === 2 ? 14 : sf === 3 ? 18 : 10, v = le(p, hb)
        const k = Math.floor(v / 16) % 2 ** nb, c = Math.floor(v / 2 ** (4 + nb)); p += hb
        const stop = p + c; if (stop > end) bad()
        if (lt === 2) { const h = huffHeader(d, p, stop); huff = h.t; p = h.end }
        if (!huff) bad()
        lit = new Uint8Array(k)
        const { log, sym, len } = huff!
        const stream = (from: number, to2: number, a: number, b: number) => {
          const r = new Back(d, from, to2)
          for (let i = a; i < b; i++) { const s = r.peek(log); lit[i] = sym[s]; r.pos -= len[s] }
          if (r.pos !== 0) bad()
        }
        if (sf === 0) stream(p, stop, 0, k)
        else {
          const part = k + 3 >> 2, s1 = le(p, 2), s2 = le(p + 2, 2), s3 = le(p + 4, 2), q = p + 6
          if (q + s1 + s2 + s3 >= stop || 3 * part > k) bad()
          stream(q, q + s1, 0, part); stream(q + s1, q + s1 + s2, part, 2 * part); stream(q + s1 + s2, q + s1 + s2 + s3, 2 * part, 3 * part); stream(q + s1 + s2 + s3, stop, 3 * part, k)
        }
        p = stop
      }
      // ---------- Folgen aus Literalen und Wiederholungen ----------
      let ns = le(p++, 1)
      if (ns === 255) { ns = le(p, 2) + 0x7f00; p += 2 } else if (ns >= 128) ns = (ns - 128 << 8) + le(p++, 1)
      let lp = 0
      if (ns) {
        const modes = le(p++, 1); if (modes & 3) bad()
        const table = (mode: number, std: number[], stdLog: number, maxLog: number, maxSym: number, old: Fse | null): Fse => {
          if (mode === 0) return fseTable(std, stdLog)
          if (mode === 1) { const s = d[p++]; if (s > maxSym) bad(); return { log: 0, sym: Uint8Array.of(s), bits: Uint8Array.of(0), base: Uint16Array.of(0) } }
          if (mode === 2) { const r = fseHeader(d, p, end, maxLog, maxSym); p = r.end; return r.t }
          return old ?? bad()
        }
        tl = table(modes >> 6, LL_STD, 6, 9, 35, tl); to = table(modes >> 4 & 3, OF_STD, 5, 8, 31, to); tm = table(modes >> 2 & 3, ML_STD, 6, 9, 52, tm)
        const b = new Back(d, p, end)
        let sl = b.read(tl.log), so = b.read(to.log), sm = b.read(tm.log)
        for (let i = 0; i < ns; i++) {
          const oc = to.sym[so], [mv, mb] = ML[tm.sym[sm]], [lv, lb] = LL[tl.sym[sl]]
          const ov = 2 ** oc + b.read(oc), ml = mv + b.read(mb), ll = lv + b.read(lb)
          let off: number
          if (ov > 3) { off = ov - 3; rep[2] = rep[1]; rep[1] = rep[0]; rep[0] = off } else {
            const k = ov - 1 + (ll ? 0 : 1)
            off = k === 3 ? rep[0] - 1 : rep[k]
            if (k) { if (k > 1) rep[2] = rep[1]; rep[1] = rep[0]; rep[0] = off }
          }
          if (i < ns - 1) { sl = tl.base[sl] + b.read(tl.bits[sl]); sm = tm.base[sm] + b.read(tm.bits[sm]); so = to.base[so] + b.read(to.bits[so]) }
          if (b.pos < 0 || lp + ll > lit!.length || off < 1 || off > n - start + ll) bad()
          room(ll + ml)
          out.set(lit!.subarray(lp, lp + ll), n); n += ll; lp += ll
          if (off >= ml) out.copyWithin(n, n - off, n - off + ml); else for (let k = 0; k < ml; k++) out[n + k] = out[n + k - off]
          n += ml
        }
        if (b.pos !== 0) bad()
      }
      const restLit = lit!.subarray(lp); room(restLit.length); out.set(restLit, n); n += restLit.length
      p = end
    }
    if (desc & 4) p += 4 // Prüfsumme
    if (want >= 0 && n - start !== want) bad()
  }
  return out.slice(0, n)
}
