// EasyEDA Pro: Arbeitsdatei .eprj2 (bzw. .eprj) – eine SQLite-Datenbank.
// Der Projektinhalt liegt nicht in Klartext-Tabellen, sondern als Änderungsprotokoll in „history_data": je Speicherstand
// ein oder mehrere Stücke, jedes AES-128-GCM-verschlüsselt (Schlüssel und IV stehen in der Tabelle project_history_<Zweig>:
// Schlüssel = Spalte key, IV = uuid des Speicherstands) und gzip-gepackt. Entschlüsselt ergibt sich dasselbe Zeilenformat
// wie in der .epru ({Kopf}||{Daten}|), nur fortlaufend: spätere Zeilen ersetzen frühere, leere Daten löschen ein Objekt.
// Aufbau nachvollzogen an der lokal installierten EasyEDA Pro 3.2 (Klasse mit „aes-128-gcm" und gzip, Ablage in history_data).
// Alles hier ist reines TypeScript, damit es auch im Browser (Renderer, Web-Vorschau) läuft – ohne node:sqlite und node:crypto.
import { gunzipSync } from 'fflate'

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
  private dec = new TextDecoder('utf-8')
  private master: { type: string; name: string; root: number; sql: string }[]
  constructor(private b: Uint8Array) {
    if (new TextDecoder('latin1').decode(b.subarray(0, 15)) !== 'SQLite format 3') throw new Error('Keine SQLite-Datei')
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const ps = this.dv.getUint16(16)
    this.pageSize = ps === 1 ? 65536 : ps
    this.usable = this.pageSize - b[20]
    this.wal = b[18] === 2 || b[19] === 2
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
    const pk = pkColumn(this.master.find(x => x.name === name)?.sql ?? '')
    return t.rows.map(r => { const o: Record<string, Val> = {}; t.cols.forEach((c, i) => { o[c] = r.vals[i] ?? null }); if (pk && o[pk] === null) o[pk] = r.rowid; return o })
  }
  private page(n: number) { return (n - 1) * this.pageSize }
  private scan(root: number): { rowid: number; vals: Val[] }[] {
    const out: { rowid: number; vals: Val[] }[] = []
    const stack = [root], seen = new Set<number>()
    while (stack.length) {
      const pg = stack.pop()!
      if (seen.has(pg) || pg < 1 || this.page(pg) >= this.b.length) continue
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

/** Spaltennamen aus CREATE TABLE … ( … ) */
function columnsOf(sql: string): string[] {
  const a = sql.indexOf('('), z = sql.lastIndexOf(')')
  if (a < 0 || z < a) return []
  const body = sql.slice(a + 1, z), parts: string[] = []
  let depth = 0, cur = ''
  for (const ch of body) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { parts.push(cur); cur = '' } else cur += ch }
  parts.push(cur)
  return parts.map(p => p.trim()).filter(p => p && !/^(PRIMARY|CONSTRAINT|UNIQUE|FOREIGN|CHECK)\b/i.test(p)).map(p => p.replace(/^["'`[]?([^"'`\]\s]+)["'`\]]?.*$/s, '$1'))
}
function pkColumn(sql: string): string {
  for (const def of sql.slice(sql.indexOf('(') + 1).split(',')) {
    const m = /^\s*["'`]?(\w+)["'`]?\s+INTEGER\b[^,]*\bPRIMARY\s+KEY/i.exec(def)
    if (m) return m[1]
  }
  return ''
}

// ---------- AES-128-GCM (nur Entschlüsseln; das Prüfetikett wird nicht ausgewertet – gzip prüft den Inhalt) ----------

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
const toBig = (b: Uint8Array) => b.reduce((v, x) => (v << 8n) | BigInt(x), 0n)
const fromBig = (v: bigint) => { const b = new Uint8Array(16); for (let i = 15; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n } return b }
function gfMul(x: bigint, y: bigint): bigint {
  const R = 0xe1n << 120n
  let z = 0n, v = y
  for (let i = 127; i >= 0; i--) { if ((x >> BigInt(i)) & 1n) z ^= v; v = v & 1n ? (v >> 1n) ^ R : v >> 1n }
  return z
}
const hexBytes = (h: string) => new Uint8Array((h.match(/../g) ?? []).map(x => parseInt(x, 16)))

/** AES-128-GCM entschlüsseln; data = Geheimtext + 16 Byte Prüfetikett. */
export function aesGcmDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
  const w = expandKey(key), H = new Uint8Array(16)
  encryptBlock(w, new Uint8Array(16), H)
  let j0: Uint8Array
  if (iv.length === 12) { j0 = new Uint8Array(16); j0.set(iv); j0[15] = 1 }
  else {
    const h = toBig(H), blocks = Math.ceil(iv.length / 16)
    let y = 0n
    for (let i = 0; i < blocks; i++) { const blk = new Uint8Array(16); blk.set(iv.subarray(i * 16, i * 16 + 16)); y = gfMul(y ^ toBig(blk), h) }
    y = gfMul(y ^ BigInt(iv.length * 8), h)
    j0 = fromBig(y)
  }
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

// ---------- Projekt aus der .eprj2 ----------

export interface Eprj2Project { name: string; text: string; warnings: string[] }

/** Setzt den letzten Stand des Projekts aus dem Änderungsprotokoll zusammen (Text im .epru-Zeilenformat). */
export function readEprj2(bytes: Uint8Array): Eprj2Project {
  const db = new SqliteFile(bytes)
  const warnings: string[] = []
  if (db.wal) warnings.push('Die .eprj2 nutzt ein Schreibprotokoll (WAL); Änderungen, die EasyEDA noch nicht zurückgeschrieben hat, fehlen ggf. – EasyEDA vor dem Öffnen schließen.')
  const projects = db.objects('projects')
  const proj = projects[0]
  const branch = String(proj?.branch_uuid ?? '')
  const tables = db.tables()
  const tbl = tables.find(t => t === `project_history_${branch}`) ?? tables.find(t => /^project_history_[0-9a-f]+$/i.test(t))
  if (!tbl) {
    if (db.objects('documents').length) throw new Error('Diese .eprj2 hat noch das ältere Tabellenformat (Dokumente im Klartext) – bitte in EasyEDA Pro als .epro2 speichern.')
    throw new Error('In dieser .eprj2 liegt kein Änderungsprotokoll (project_history_…) – bitte in EasyEDA Pro als .epro2 speichern.')
  }
  const hist = db.objects(tbl)
  const data = new Map<string, string>()
  for (const r of db.objects('history_data')) data.set(String(r.uuid), String(r.dataStr ?? ''))
  // Kette vom jüngsten Stand über „parent" zurück
  const byUuid = new Map(hist.map(h => [String(h.uuid), h]))
  const last = [...hist].sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0))[0]
  if (!last) throw new Error('Das Änderungsprotokoll der .eprj2 ist leer.')
  const chain: Record<string, Val>[] = []
  for (let h: Record<string, Val> | undefined = last, guard = 0; h && guard < 100000; guard++) { chain.unshift(h); h = h.parent ? byUuid.get(String(h.parent)) : undefined }
  if (chain.length < hist.length) warnings.push(`${hist.length - chain.length} Speicherstände liegen auf einem Seitenzweig und sind nicht berücksichtigt.`)
  const dec = (b64s: string, key: string, iv: string) => new TextDecoder('utf-8').decode(gunzipSync(aesGcmDecrypt(hexBytes(key), hexBytes(iv), b64(b64s))))
  // Ab dem jüngsten Vollstand (snapshot) reicht es, die späteren Änderungen anzuhängen
  let start = 0, text = ''
  for (let i = chain.length - 1; i >= 0; i--) {
    const s = chain[i].snapshot ? data.get(String(chain[i].snapshot)) : undefined
    if (s) { try { text = dec(s, String(chain[i].key), String(chain[i].snapshot)) + '\n'; start = i + 1; break } catch { /* älteren Stand versuchen */ } }
  }
  let bad = 0
  for (const h of chain.slice(start)) {
    const id = String(h.uuid), key = String(h.key)
    const pieces = [...data.keys()].filter(k => k === id || k.startsWith(id + '-')).sort((a, b) => Number(a.slice(id.length + 1) || 0) - Number(b.slice(id.length + 1) || 0))
    for (const k of pieces) { try { text += dec(data.get(k)!, key, id) + '\n' } catch { bad++ } }
  }
  if (bad) warnings.push(`${bad} Stück(e) des Änderungsprotokolls ließen sich nicht entschlüsseln und fehlen.`)
  if (!text.trim()) throw new Error('Das Änderungsprotokoll der .eprj2 ließ sich nicht lesen.')
  return { name: String(proj?.name ?? ''), text, warnings }
}
