// EasyEDA Pro: Arbeitsdateien .eprj2 und .eprj – SQLite-Datenbanken.
// Neu (.eprj2): Der Projektinhalt liegt nicht in Klartext-Tabellen, sondern als Änderungsprotokoll in „history_data": je
// Speicherstand ein oder mehrere Stücke, jedes AES-128-GCM-verschlüsselt (Schlüssel und IV stehen in der Tabelle
// project_history_<Zweig>: Schlüssel = Spalte key, IV = uuid des Speicherstands) und gzip-gepackt. Entschlüsselt ergibt sich
// dasselbe Zeilenformat wie in der .epru ({Kopf}||{Daten}|), nur fortlaufend. Welcher Stand gilt, sagt „branches".
// Alt (.eprj): Die Dokumente stehen im Klartext in Tabellen, im Format der .epro („V2", siehe eproV2.ts).
// Aufbau nachvollzogen an der lokal installierten EasyEDA Pro 3.2 (Klasse mit „aes-128-gcm" und gzip, Ablage in history_data).
// Alles hier ist reines TypeScript, damit es auch im Browser (Renderer, Web-Vorschau) läuft – ohne node:sqlite und node:crypto.
import { Inflate } from 'pako'
import { docsOfV2, docsToEpru, type V2Project } from './eproV2'
import { lostNote, type Lost } from './parts'

// ---------- SQLite (nur lesen, nur Tabellen-B-Bäume) ----------

type Val = number | string | Uint8Array | null
export interface SqlTable { name: string; cols: string[]; rows: { rowid: number; vals: Val[] }[] }

function varint(b: Uint8Array, o: number): [number, number] {
  let v = 0
  for (let i = 0; i < 8; i++) { const c = b[o + i]; v = v * 128 + (c & 0x7f); if (!(c & 0x80)) return [v, i + 1] }
  return [v * 256 + b[o + 8], 9]
}

/** Liest eine SQLite-Datei. Nur was für EasyEDA nötig ist: Tabellen nach Namen, Zeilen mit allen Spalten. */
export class SqliteFile {
  private dv: DataView
  readonly pageSize: number
  private usable: number
  readonly wal: boolean
  /** Es fehlen Seiten: Datei abgeschnitten oder beschädigt, gelesen ist nur der Rest */
  broken = false
  private dec = new TextDecoder('utf-8')
  private master: { type: string; name: string; root: number; sql: string }[]
  constructor(private b: Uint8Array) {
    if (new TextDecoder('latin1').decode(b.subarray(0, 15)) !== 'SQLite format 3') throw new Error('Keine SQLite-Datei')
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const ps = this.dv.getUint16(16)
    this.pageSize = ps === 1 ? 65536 : ps
    this.usable = this.pageSize - b[20]
    this.wal = b[18] === 2 || b[19] === 2
    // Der Kopf nennt die Zahl der Seiten; sie gilt, wenn die beiden Zähler daneben gleich sind
    if (this.dv.getUint32(24) === this.dv.getUint32(92) && this.dv.getUint32(28) * this.pageSize > b.length) this.broken = true
    this.master = this.scan(1).map(r => ({ type: String(r.vals[0] ?? ''), name: String(r.vals[1] ?? ''), root: Number(r.vals[3] ?? 0), sql: String(r.vals[4] ?? '') }))
  }
  tables(): string[] { return this.master.filter(m => m.type === 'table').map(m => m.name) }
  table(name: string): SqlTable | null {
    const m = this.master.find(x => x.type === 'table' && x.name === name)
    if (!m || !m.root) return null
    return { name, cols: columnsOf(m.sql), rows: this.scan(m.root) }
  }
  /** Zeilen als Objekte; eine INTEGER PRIMARY KEY-Spalte (in der Datei NULL) bekommt die rowid. */
  objects(name: string): Record<string, Val>[] {
    const t = this.table(name); if (!t) return []
    const pk = rowidColumn(this.master.find(x => x.name === name)?.sql ?? '')
    return t.rows.map(r => { const o: Record<string, Val> = {}; t.cols.forEach((c, i) => { o[c] = r.vals[i] ?? null }); if (pk && o[pk] === null) o[pk] = r.rowid; return o })
  }
  private page(n: number) { return (n - 1) * this.pageSize }
  private scan(root: number): { rowid: number; vals: Val[] }[] {
    const out: { rowid: number; vals: Val[] }[] = []
    const stack = [root], seen = new Set<number>()
    while (stack.length) {
      const pg = stack.pop()!
      if (seen.has(pg)) continue
      if (pg < 1 || this.page(pg) >= this.b.length) { this.broken = true; continue }
      seen.add(pg)
      const base = this.page(pg), h = base + (pg === 1 ? 100 : 0), type = this.b[h]
      const cells = this.dv.getUint16(h + 3), hdr = type === 5 || type === 2 ? 12 : 8
      if (type === 5) {
        const kids: number[] = []
        for (let i = 0; i < cells; i++) kids.push(this.dv.getUint32(base + this.dv.getUint16(h + hdr + i * 2)))
        kids.push(this.dv.getUint32(h + 8))
        for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i])
      } else if (type === 13) {
        const rows: { rowid: number; vals: Val[] }[] = []
        for (let i = 0; i < cells; i++) {
          let o = base + this.dv.getUint16(h + hdr + i * 2)
          const [len, l1] = varint(this.b, o); o += l1
          const [rowid, l2] = varint(this.b, o); o += l2
          rows.push({ rowid, vals: this.record(this.payload(o, len)) })
        }
        out.push(...rows)
      }
    }
    return out.sort((a, b) => a.rowid - b.rowid)
  }
  /** Nutzdaten einer Zelle, auch über Überlaufseiten verteilt. */
  private payload(o: number, len: number): Uint8Array {
    const U = this.usable, X = U - 35
    if (len <= X) return this.b.subarray(o, o + len)
    const M = Math.floor((U - 12) * 32 / 255) - 23, K = M + ((len - M) % (U - 4)), local = K <= X ? K : M
    const out = new Uint8Array(len)
    out.set(this.b.subarray(o, o + local), 0)
    let got = local, next = this.dv.getUint32(o + local), guard = 0
    while (got < len && next && guard++ < 1e6) {
      const p = this.page(next), n = Math.min(U - 4, len - got)
      out.set(this.b.subarray(p + 4, p + 4 + n), got); got += n
      next = this.dv.getUint32(p)
    }
    return out
  }
  private record(p: Uint8Array): Val[] {
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength)
    const [hlen, l0] = varint(p, 0)
    const types: number[] = []
    for (let o = l0; o < hlen;) { const [t, l] = varint(p, o); types.push(t); o += l }
    const vals: Val[] = []
    let o = hlen
    for (const t of types) {
      if (t === 0) vals.push(null)
      else if (t >= 1 && t <= 6) {
        const n = [0, 1, 2, 3, 4, 6, 8][t]
        let v = 0
        for (let i = 0; i < n; i++) v = v * 256 + p[o + i]
        if (p[o] & 0x80) v -= 2 ** (8 * n)
        vals.push(v); o += n
      } else if (t === 7) { vals.push(dv.getFloat64(o)); o += 8 }
      else if (t === 8 || t === 9) vals.push(t - 8)
      else if (t >= 12) {
        const n = Math.floor((t - (t % 2 ? 13 : 12)) / 2), s = p.subarray(o, o + n)
        vals.push(t % 2 ? this.dec.decode(s) : s.slice()); o += n
      } else vals.push(null)
    }
    return vals
  }
}

/**
 * Teile der Klammer von CREATE TABLE … ( … ), an Kommas getrennt. Kommas und Klammern in Zeichenketten, Namen
 * („"a,b"", [a,b]) und Unterklammern (DEFAULT ('x,y'), CHECK (…)) trennen nicht, Kommentare fallen weg.
 */
function tableParts(sql: string): string[] {
  const out: string[] = []
  let depth = 0, cur = '', i = 0
  while (i < sql.length) {
    const c = sql[i], two = sql.slice(i, i + 2)
    if (two === '--') { const e = sql.indexOf('\n', i); i = e < 0 ? sql.length : e; continue }
    if (two === '/*') { const e = sql.indexOf('*/', i + 2); i = e < 0 ? sql.length : e + 2; continue }
    if (c === '"' || c === "'" || c === '`' || c === '[') {
      const end = c === '[' ? ']' : c
      let e = i + 1
      while (e < sql.length && (sql[e] !== end || (end !== ']' && sql[e + 1] === end))) e += sql[e] === end ? 2 : 1 // doppelt = das Zeichen selbst
      if (depth) cur += sql.slice(i, e + 1)
      i = e + 1; continue
    }
    if (c === '(') { depth++; if (depth === 1) { i++; continue } }
    if (c === ')') { depth--; if (depth === 0) break }
    if (c === ',' && depth === 1) { out.push(cur); cur = '' } else if (depth) cur += c
    i++
  }
  return [...out, cur].map(p => p.trim()).filter(Boolean)
}
const CONSTRAINT = /^(PRIMARY|CONSTRAINT|UNIQUE|FOREIGN|CHECK)\b/i
const nameOf = (p: string): { name: string; rest: string } => {
  const m = /^(?:"((?:[^"]|"")*)"|'((?:[^']|\'\')*)'|`((?:[^`]|``)*)`|\[([^\]]*)\]|([^\s(]+))\s*([\s\S]*)$/.exec(p)
  return { name: (m?.[1]?.replace(/""/g, '"') ?? m?.[2]?.replace(/\'\'/g, "'") ?? m?.[3]?.replace(/``/g, '`') ?? m?.[4] ?? m?.[5] ?? '').trim(), rest: m?.[6] ?? '' }
}
/** Spaltennamen einer Tabelle */
export const columnsOf = (sql: string): string[] => tableParts(sql).filter(p => !CONSTRAINT.test(p)).map(p => nameOf(p).name)
/** Spalte, die nur die Zeilennummer wiederholt und in der Datei leer ist: genau „INTEGER PRIMARY KEY", an der Spalte oder als eigene Angabe */
export function rowidColumn(sql: string): string {
  const parts = tableParts(sql), cols = parts.filter(p => !CONSTRAINT.test(p)).map(nameOf), int = (c: { rest: string }) => /^INTEGER\b/i.test(c.rest)
  const own = cols.find(c => int(c) && /\bPRIMARY\s+KEY\b(?!\s+DESC)/i.test(c.rest)); if (own) return own.name
  const key = /^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([\s\S]*)\)/i.exec(parts.find(p => CONSTRAINT.test(p) && /PRIMARY\s+KEY/i.test(p)) ?? '')?.[1] ?? ''
  // genau eine Spalte: Ein Komma darf nur im gequoteten Namen selbst stehen ("a,b"), sonst trennt es mehrere
  const k = nameOf(key.trim()), n = k.rest.includes(',') || (/^[^"'`[]/.test(key.trim()) && k.name.includes(',')) ? '' : k.name
  return n ? cols.find(c => c.name === n && int(c))?.name ?? '' : ''
}

/**
 * Schreibprotokoll (-wal) einarbeiten: Solange EasyEDA läuft, stehen die jüngsten Änderungen nur dort. Gültig sind die Seiten,
 * deren Kennung und fortlaufende Prüfsumme stimmen, bis zur letzten abgeschlossenen Buchung; der Rest ist ein alter oder halber Eintrag.
 */
export const withWal = (db: Uint8Array, wal: Uint8Array): Uint8Array => readWal(db, wal).db
/** whole: Das Protokoll ist bis zum Ende verstanden. false = Kopf fremd oder beschädigt, oder nach der letzten Buchung folgt noch ein abgerissener, falscher oder nicht abgeschlossener Eintrag. */
function readWal(db: Uint8Array, wal: Uint8Array): { db: Uint8Array; whole: boolean } {
  if (wal.length < 32) return { db, whole: !wal.length }
  const v = new DataView(wal.buffer, wal.byteOffset, wal.byteLength), magic = v.getUint32(0), page = v.getUint32(8)
  if ((magic & 0xfffffffe) >>> 0 !== 0x377f0682 || page < 512 || page > 65536) return { db, whole: false }
  const little = !(magic & 1), salt = [v.getUint32(16), v.getUint32(20)]
  let a = 0, b = 0
  const sum = (from: number, to: number) => { for (let o = from; o < to; o += 8) { a = (a + v.getUint32(o, little) + b) >>> 0; b = (b + v.getUint32(o + 4, little) + a) >>> 0 } }
  sum(0, 24); if (a !== v.getUint32(24) || b !== v.getUint32(28)) return { db, whole: false }
  let pages = new Map<number, number>(), done = pages, size = 0, whole = true
  for (let o = 32; o < wal.length; o += 24 + page) {
    if (o + 16 > wal.length) { whole = false; break }
    // andere Kennung: Rest eines früheren, längst eingearbeiteten Protokolls – das ist der Normalfall
    if (v.getUint32(o + 8) !== salt[0] || v.getUint32(o + 12) !== salt[1]) break
    if (o + 24 + page > wal.length) { whole = false; break }
    sum(o, o + 8); sum(o + 24, o + 24 + page)
    if (a !== v.getUint32(o + 16) || b !== v.getUint32(o + 20)) { whole = false; break }
    pages.set(v.getUint32(o), o + 24)
    const commit = v.getUint32(o + 4)
    whole = !!commit
    if (commit) { done = new Map(pages); pages = new Map(pages); size = commit }
  }
  if (!size) return { db, whole }
  const out = new Uint8Array(size * page); out.set(db.subarray(0, Math.min(db.length, out.length)))
  for (const [n, o] of done) if (n >= 1 && n <= size) out.set(wal.subarray(o, o + page), (n - 1) * page)
  return { db: out, whole }
}

/**
 * Datenbank mit eingearbeitetem Schreibprotokoll (null = es liegt keins daneben). Ist es ganz gelesen, fällt auch der Vermerk
 * „zusammen mit -wal lesen" im Dateikopf weg. Sonst bleibt er stehen, und der Import weist auf womöglich fehlende Änderungen hin.
 */
export function settleDb(db: Uint8Array, wal: Uint8Array | null): Uint8Array {
  const r = wal?.length ? readWal(db, wal) : { db, whole: true }, out = r.db.slice()
  if (!r.whole) { out[18] = out[19] = 2; return out }
  if (out[18] === 2) out[18] = 1
  if (out[19] === 2) out[19] = 1
  return out
}

// ---------- AES-128-GCM (nur Entschlüsseln, mit Prüfung des Etiketts) ----------

const SBOX = (() => {
  const s = new Uint8Array(256)
  let p = 1, q = 1
  do {
    p = p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0)
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff; if (q & 0x80) q ^= 0x09
    const x = q ^ ((q << 1) | (q >> 7)) & 0xff ^ ((q << 2) | (q >> 6)) & 0xff ^ ((q << 3) | (q >> 5)) & 0xff ^ ((q << 4) | (q >> 4)) & 0xff
    s[p] = (x ^ 0x63) & 0xff
  } while (p !== 1)
  s[0] = 0x63
  return s
})()
const xt = (a: number) => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff

function expandKey(k: Uint8Array): Uint8Array {
  const w = new Uint8Array(176); w.set(k)
  let rcon = 1
  for (let i = 16; i < 176; i += 4) {
    let t0 = w[i - 4], t1 = w[i - 3], t2 = w[i - 2], t3 = w[i - 1]
    if (i % 16 === 0) { const a = t0; t0 = SBOX[t1] ^ rcon; t1 = SBOX[t2]; t2 = SBOX[t3]; t3 = SBOX[a]; rcon = xt(rcon) }
    w[i] = w[i - 16] ^ t0; w[i + 1] = w[i - 15] ^ t1; w[i + 2] = w[i - 14] ^ t2; w[i + 3] = w[i - 13] ^ t3
  }
  return w
}
function encryptBlock(w: Uint8Array, inp: Uint8Array, out: Uint8Array) {
  const s = new Uint8Array(16)
  for (let i = 0; i < 16; i++) s[i] = inp[i] ^ w[i]
  const t = new Uint8Array(16)
  for (let r = 1; r <= 10; r++) {
    // SubBytes + ShiftRows
    for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) t[c * 4 + row] = SBOX[s[((c + row) % 4) * 4 + row]]
    if (r < 10) for (let c = 0; c < 4; c++) {
      const a0 = t[c * 4], a1 = t[c * 4 + 1], a2 = t[c * 4 + 2], a3 = t[c * 4 + 3], x = a0 ^ a1 ^ a2 ^ a3
      t[c * 4] = a0 ^ x ^ xt(a0 ^ a1); t[c * 4 + 1] = a1 ^ x ^ xt(a1 ^ a2); t[c * 4 + 2] = a2 ^ x ^ xt(a2 ^ a3); t[c * 4 + 3] = a3 ^ x ^ xt(a3 ^ a0)
    }
    for (let i = 0; i < 16; i++) s[i] = t[i] ^ w[r * 16 + i]
  }
  out.set(s)
}
/**
 * GHASH, die Prüfsumme von GCM, über data (auf volle Blöcke ergänzt) und den Längenblock. Mit 4-Bit-Tabellen statt BigInt:
 * einige MB brauchen Bruchteile einer Sekunde. Ein Wert sind vier 32-Bit-Wörter, das höchste zuerst; mal x heißt rechts schieben.
 */
function ghash(H: Uint8Array, data: Uint8Array, lengths: [number, number]): Uint8Array {
  const half = (w: number[]) => [(w[0] >>> 1) ^ (w[3] & 1 ? 0xe1000000 : 0), (w[1] >>> 1) | (w[0] << 31), (w[2] >>> 1) | (w[1] << 31), (w[3] >>> 1) | (w[2] << 31)].map(x => x >>> 0)
  const T = new Uint32Array(64), R = new Uint32Array(16), hv = new DataView(H.buffer, H.byteOffset, 16)
  let w = [0, 4, 8, 12].map(o => hv.getUint32(o))
  for (let i = 8; i; i >>= 1) { T.set(w, i * 4); w = half(w) }
  for (let i = 2; i < 16; i <<= 1) for (let j = 1; j < i; j++) for (let k = 0; k < 4; k++) T[(i + j) * 4 + k] = T[i * 4 + k] ^ T[j * 4 + k]
  for (let r = 0; r < 16; r++) { let z = [0, 0, 0, r]; for (let k = 0; k < 4; k++) z = half(z); R[r] = z[0] }
  const y = new Uint8Array(16), yv = new DataView(y.buffer)
  const mul = () => {
    let z0 = 0, z1 = 0, z2 = 0, z3 = 0
    for (let i = 31; i >= 0; i--) {
      const n = i & 1 ? y[i >> 1] & 15 : y[i >> 1] >> 4, r = z3 & 15, t = n * 4
      z3 = ((z3 >>> 4) | (z2 << 28)) ^ T[t + 3]; z2 = ((z2 >>> 4) | (z1 << 28)) ^ T[t + 2]; z1 = ((z1 >>> 4) | (z0 << 28)) ^ T[t + 1]; z0 = (z0 >>> 4) ^ R[r] ^ T[t]
    }
    yv.setUint32(0, z0 >>> 0); yv.setUint32(4, z1 >>> 0); yv.setUint32(8, z2 >>> 0); yv.setUint32(12, z3 >>> 0)
  }
  for (let o = 0; o < data.length; o += 16) { for (let i = 0; i < 16 && o + i < data.length; i++) y[i] ^= data[o + i]; mul() }
  // Längen in Bit als zwei 64-Bit-Zahlen
  const l = new Uint8Array(16), lv = new DataView(l.buffer)
  lengths.forEach((n, k) => { lv.setUint32(k * 8, Math.floor(n / 2 ** 29)); lv.setUint32(k * 8 + 4, (n * 8) >>> 0) })
  for (let i = 0; i < 16; i++) y[i] ^= l[i]
  mul()
  return y
}
const hexBytes = (h: string) => new Uint8Array((h.match(/../g) ?? []).map(x => parseInt(x, 16)))

/** AES-128-GCM entschlüsseln; data = Geheimtext + 16 Byte Prüfetikett. Passt das Etikett nicht, sind die Daten beschädigt (oder der Schlüssel falsch): Fehler statt Datenmüll. */
export function aesGcmDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
  if (data.length < 16) throw new Error('Zu kurz für verschlüsselte Daten')
  const w = expandKey(key), H = new Uint8Array(16)
  encryptBlock(w, new Uint8Array(16), H)
  let j0: Uint8Array
  if (iv.length === 12) { j0 = new Uint8Array(16); j0.set(iv); j0[15] = 1 } else j0 = ghash(H, iv, [0, iv.length])
  const mask = new Uint8Array(16), body = data.subarray(0, data.length - 16), tag = ghash(H, body, [0, body.length])
  encryptBlock(w, j0, mask)
  if (tag.some((x, i) => (x ^ mask[i]) !== data[body.length + i])) throw new Error('Prüfsumme falsch')
  const n = data.length - 16, out = new Uint8Array(Math.max(0, n)), ctr = j0.slice(), ks = new Uint8Array(16)
  const dv = new DataView(ctr.buffer)
  for (let o = 0; o < n; o += 16) {
    dv.setUint32(12, (dv.getUint32(12) + 1) >>> 0)
    encryptBlock(w, ctr, ks)
    for (let i = 0; i < 16 && o + i < n; i++) out[o + i] = data[o + i] ^ ks[i]
  }
  return out
}

const b64 = (s: string): Uint8Array => {
  if (typeof atob === 'function') { const t = atob(s); const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b }
  return new Uint8Array(Buffer.from(s, 'base64'))
}

// ---------- Projekt aus der Datenbank ----------

export interface Eprj2Project { name: string; text: string; warnings: string[] }

const txt = (v: Val | undefined) => typeof v === 'string' || typeof v === 'number' ? String(v) : ''
/**
 * Gepackten Stand auspacken. Die Größe am Ende der Daten ist nur eine Behauptung: Beim Auspacken wird mitgezählt und abgebrochen,
 * sobald mehr herauskommt, und die Prüfsumme muss stimmen. Aus wenigen kB dürfen nicht Gigabytes werden. budget zählt über alle Stücke.
 */
export function gunzipMax(d: Uint8Array, budget = { left: 600e6 }): Uint8Array {
  const n = d.length < 18 ? NaN : new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(d.length - 4, true)
  const broken = 'Ein gepackter Stand der Datei ist beschädigt.'
  if (!(n <= d.length * 1040 + 1000)) throw new Error(broken)
  if ((budget.left -= n) < 0) throw new Error('Die Datei ist ausgepackt zu groß.')
  const out = new Uint8Array(n), inf = new Inflate({ chunkSize: 1 << 16 }); let at = 0
  inf.onData = c => { const b = c as Uint8Array; if (at + b.length > n) throw new Error(broken); out.set(b, at); at += b.length }
  if (!inf.push(d, true) || inf.err || at !== n) throw new Error(broken)
  return out
}
/** Dokumente liegen im Klartext, einzelne als „base64…" mit gzip gepackt; die Grenze gilt für alle Zeilen der Datei zusammen */
const unpacker = () => { const budget = { left: 600e6 }; return (v: Val | undefined) => { const t = txt(v); return t.startsWith('base64') ? new TextDecoder('utf-8').decode(gunzipMax(b64(t.slice(6)), budget)) : t } }

/** Ältere Datenbank (.eprj): Dokumente, Symbole und Bauformen im Klartext → Text im .epru-Zeilenformat */
function readPlainDb(db: SqliteFile): Eprj2Project {
  const plain = unpacker(), docs = db.objects('documents'), comps = db.objects('components'), proj = db.objects('projects')[0], attrs = new Map<string, Record<string, unknown>>()
  for (const a of db.objects('attributes')) { const k = txt(a.device_uuid), m = attrs.get(k) ?? {}; m[txt(a.key)] = txt(a.value); attrs.set(k, m) }
  /** Beiwerk einer Platine (Füllungen, Schriftumrisse): Zeilen, deren Pfad ihre Kennung nennt */
  const beside = (table: string, uuid: string) => db.objects(table).filter(r => txt(r.path).startsWith(uuid)).map(r => plain(r.dataStr)).join('\n')
  const name = (r: Record<string, Val>) => txt(r.display_title) || txt(r.title)
  let boards: { sch?: string; name?: string; pcb?: string }[] = []
  try { const b = JSON.parse(txt(proj?.boards) || '[]') as unknown; if (Array.isArray(b)) boards = b as typeof boards } catch { /* ohne Zuordnung */ }
  const p: V2Project = {
    title: txt(proj?.name),
    devices: db.objects('devices').map(d => ({ uuid: txt(d.uuid), title: name(d), attributes: attrs.get(txt(d.uuid)) ?? {} })),
    symbols: comps.filter(c => c.docType !== 4).map(c => ({ uuid: txt(c.uuid), title: name(c), kind: Number(c.docType), text: plain(c.dataStr) })),
    footprints: comps.filter(c => c.docType === 4).map(c => ({ uuid: txt(c.uuid), title: name(c), text: plain(c.dataStr) })),
    schematics: db.objects('schematics').map(x => ({ uuid: txt(x.uuid), title: txt(x.display_name) || txt(x.name) })),
    sheets: docs.filter(d => d.docType === 1).map(d => ({ uuid: txt(d.uuid), schematic: txt(d.schematic_uuid), title: name(d), order: Number(d.sheet_id ?? 0), text: plain(d.dataStr) })),
    pcbs: docs.filter(d => d.docType === 3).map(d => ({ uuid: txt(d.uuid), title: name(d), text: plain(d.dataStr), poured: beside('coppers', txt(d.uuid)), fonts: beside('texts', txt(d.uuid)) })),
    boards: boards.map(b => ({ name: txt(b.name), schematic: txt(b.sch), pcb: txt(b.pcb) }))
  }
  if (!p.pcbs.length && !p.sheets.length) throw new Error('In dieser .eprj liegt weder eine Platine noch ein Schaltplan.')
  const lost: Lost = { n: 0 }, text = docsToEpru(docsOfV2(p, lost))
  return { name: p.title, text, warnings: lostNote(lost) }
}

/** Setzt den gültigen Stand des Projekts zusammen (Text im .epru-Zeilenformat). Die Datei „…-wal" daneben arbeitet vorher settleDb ein. */
export function readEprj2(bytes: Uint8Array): Eprj2Project {
  let db: SqliteFile | undefined
  try {
    db = new SqliteFile(bytes)
    const p = readDb(db)
    return db.broken ? { ...p, warnings: ['Die Datei ist abgeschnitten oder beschädigt – die Platine kann unvollständig sein. Bitte neu kopieren oder in EasyEDA Pro noch einmal speichern.', ...p.warnings] } : p
  } catch (e) { throw db?.broken || e instanceof RangeError ? new Error('die Datei ist abgeschnitten oder beschädigt') : e } // sonst stünde dort „Offset is outside the bounds"
}
function readDb(db: SqliteFile): Eprj2Project {
  const warnings: string[] = []
  if (db.wal) warnings.push('Diese EasyEDA-Datei führt ihre jüngsten Änderungen in einer zweiten Datei („…-wal"), solange EasyEDA läuft. Falls EasyEDA gerade offen ist, fehlen sie hier womöglich – EasyEDA schließen und die Platine neu öffnen.')
  const proj = db.objects('projects')[0], branch = String(proj?.branch_uuid ?? '')
  const tables = db.tables(), branches = db.objects('branches')
  const tbl = tables.find(t => t === `project_history_${branch}`) ?? tables.find(t => /^project_history_[0-9a-f]+$/i.test(t))
  if (!tbl) {
    if (db.objects('documents').length) { const p = readPlainDb(db); return { ...p, warnings: [...warnings, ...p.warnings] } }
    throw new Error('In dieser .eprj2 liegt kein Änderungsprotokoll (project_history_…) – bitte in EasyEDA Pro als .epro2 speichern.')
  }
  const hist = db.objects(tbl), byUuid = new Map(hist.map(h => [String(h.uuid), h]))
  // Stücke je Speicherstand, der Reihe nach („uuid", „uuid-1", „uuid-2" …)
  const pieces = new Map<string, { uuid: string; data: string }[]>()
  for (const r of db.objects('history_data')) { const uuid = String(r.uuid), k = r.history_uuid ? String(r.history_uuid) : uuid.replace(/-\d+$/, ''), l = pieces.get(k); if (l) l.push({ uuid, data: String(r.dataStr ?? '') }); else pieces.set(k, [{ uuid, data: String(r.dataStr ?? '') }]) }
  // Der gültige Stand steht beim Zweig: Nach dem Zurückspringen auf eine frühere Version ist das nicht der mit der höchsten Nummer
  const own = branches.find(b => tbl.endsWith(String(b.uuid))), head = byUuid.get(String(own?.history_uuid ?? '')), newest = [...hist].sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0))[0], last = head ?? newest
  if (!last) throw new Error('Das Änderungsprotokoll der .eprj2 ist leer.')
  const chain: Record<string, Val>[] = []
  let gap = false
  for (let h: Record<string, Val> | undefined = last, guard = 0; h && guard < 100000; guard++) { chain.unshift(h); const up: string = h.parent ? String(h.parent) : ''; h = up ? byUuid.get(up) : undefined; if (up && !h) gap = true }
  if (last !== newest && !chain.includes(newest)) warnings.push(`Geöffnet ist der in EasyEDA gewählte Speicherstand vom ${txt(last.created_at) || '(ohne Datum)'}. Es gibt neuere Stände, die nicht dazugehören (letzter: ${txt(newest.created_at) || 'ohne Datum'}).`)
  const live = branches.filter(b => b !== own && !b.delete_status && b.history_uuid)
  if (live.length) warnings.push(`Das Projekt hat mehrere Zweige – geöffnet ist „${txt(own?.name) || 'ohne Namen'}". Außerdem: ${live.map(b => `„${txt(b.name)}"`).join(', ')}.`)
  const budget = { left: 600e6 }, dec = (b64s: string, key: string, iv: string) => new TextDecoder('utf-8').decode(gunzipMax(aesGcmDecrypt(hexBytes(key), hexBytes(iv), b64(b64s)), budget))
  // Ab dem jüngsten Vollstand (snapshot) reicht es, die späteren Änderungen anzuhängen
  let start = 0, bad = 0
  const text: string[] = []
  for (let i = chain.length - 1; i >= 0; i--) {
    const id = String(chain[i].snapshot ?? ''), s = id ? [...pieces.values()].flat().find(x => x.uuid === id)?.data : undefined
    if (s) { try { text.push(dec(s, String(chain[i].key), id)); start = i + 1; gap = false; break } catch { /* älteren Stand versuchen */ } }
  }
  const nr = (u: string) => Number(/-(\d+)$/.exec(u)?.[1] ?? 0)
  for (const h of chain.slice(start)) for (const p of (pieces.get(String(h.uuid)) ?? []).sort((a, b) => nr(a.uuid) - nr(b.uuid))) { try { text.push(dec(p.data, String(h.key), String(h.uuid))) } catch { bad++ } }
  if (bad) warnings.push(`${bad} Stück(e) des Änderungsprotokolls sind beschädigt (Prüfsumme falsch) und fehlen – die Platine kann unvollständig oder veraltet sein. Bitte in EasyEDA Pro als .epro2 speichern und diese Datei öffnen.`)
  if (gap) warnings.push('Im Änderungsprotokoll fehlen ältere Speicherstände – die Platine kann unvollständig sein. Bitte in EasyEDA Pro als .epro2 speichern und diese Datei öffnen.')
  if (!text.join('').trim()) throw new Error('Das Änderungsprotokoll der .eprj2 ließ sich nicht lesen.')
  return { name: String(proj?.name ?? ''), text: text.join('\n'), warnings }
}
