// Ablage der Datenblätter im Datenordner von BoardLab (%USERPROFILE%\.boardlab\datenblaetter): je Bauteiltyp einmal, für alle Projekte und auch
// für die KI-Werkzeuge. Je Bauteiltyp eine kleine Datei mit Herkunft, Datum, Prüfsumme und gelesenen Werten – kein gemeinsames Verzeichnis, das
// zwei Programme gegenseitig überschreiben könnten. PDF und Text liegen je Prüfsumme einmal, auch wenn sich viele Teile ein Blatt teilen.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { SheetMatch } from '../core/datasheet/match'
import type { SheetSource } from '../core/datasheet/sources'
import type { DsPageText } from '../core/datasheet/types'
import type { DsGap, DsValue } from '../core/datasheet/values'
import { homeDir, replaceFile } from './heim'

export interface Tried { source: SheetSource; url: string; why: string; /** Adresse, die ein Mensch im Browser wohl öffnen kann */ manual?: true }
export interface SheetRecord {
  v: 1
  key: string; mpn: string; maker?: string; lcsc?: string
  state: 'da' | 'fehlt'
  /** Zeitpunkt des Ladens bzw. des letzten Versuchs (ISO) */
  at: string
  sha?: string; size?: number; pages?: number; truncated?: boolean; title?: string
  source?: SheetSource; url?: string; file?: string
  match?: SheetMatch
  /** Größen, die im Blatt stehen, aber nicht sicher für diese Ausführung gelten */
  gaps?: DsGap[]
  reader?: number
  values?: DsValue[]
  /** Was vergeblich versucht wurde */
  tried?: Tried[]
  /** Fehlschlag lag am Netz, nicht am Teil: bald wieder versuchen */
  soon?: true
  /** Prüfsummen von Blättern, die der Nutzer für dieses Teil verworfen hat: nicht wieder nehmen */
  not?: string[]
}
export const MAX_STORE = 600e6

/** Gerätenamen von Windows („COM1“, „AUX“) sind auch mit Endung keine Dateinamen; ein Unterstrich kommt in Schlüsseln sonst nicht vor */
const RESERVED = /^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)$/, fileOf = (key: string) => (RESERVED.test(key) ? key + '_' : key) + '.json'
const safeKey = (k: string) => /^[A-Z0-9]{3,60}$/.test(k), isSha = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
export class SheetStore {
  private seen = new Map<string, { at: number; r: SheetRecord }>()
  constructor(readonly dir = join(homeDir(), 'datenblaetter'), private max = MAX_STORE) {}
  private recordFile(key: string) { if (!safeKey(key)) throw new Error('Ungültiger Schlüssel'); return join(this.dir, 'teile', fileOf(key)) }
  private pdfFile(sha: string) { if (!isSha(sha)) throw new Error('Ungültige Prüfsumme'); return join(this.dir, 'pdf', sha + '.pdf') }
  private textFile(sha: string) { if (!isSha(sha)) throw new Error('Ungültige Prüfsumme'); return join(this.dir, 'text', sha + '.json.gz') }

  get(key: string): SheetRecord | undefined {
    if (!safeKey(key)) return undefined
    const f = this.recordFile(key)
    try {
      const at = statSync(f).mtimeMs, old = this.seen.get(key)
      if (old?.at === at) return old.r
      const r = JSON.parse(readFileSync(f, 'utf8')) as SheetRecord
      if (r?.v !== 1 || r.key !== key || (r.state === 'da' && !isSha(r.sha))) return undefined
      this.seen.set(key, { at, r }); return r
    } catch { this.seen.delete(key); return undefined }
  }
  put(r: SheetRecord): void { replaceFile(this.recordFile(r.key), JSON.stringify(r)); this.seen.delete(r.key) }
  all(): SheetRecord[] { try { return readdirSync(join(this.dir, 'teile')).filter(f => f.endsWith('.json')).map(f => this.get(f.slice(0, -5).replace(/_$/, ''))).filter((r): r is SheetRecord => !!r) } catch { return [] } }

  hasPdf(sha: string | undefined): boolean { return isSha(sha) && existsSync(this.pdfFile(sha)) }
  pdf(sha: string): Uint8Array | null { try { const f = this.pdfFile(sha), b = readFileSync(f); const now = new Date(); try { utimesSync(f, now, now) } catch { /* nur für die Reihenfolge beim Aufräumen */ } return b } catch { return null } }
  pdfPath(sha: string): string { return this.pdfFile(sha) }
  putPdf(sha: string, bytes: Uint8Array, texts: DsPageText[]): void {
    if (!this.hasPdf(sha)) { this.room(bytes.length); replaceFile(this.pdfFile(sha), bytes) }
    this.putText(sha, texts)
  }
  putText(sha: string, texts: DsPageText[]): void { replaceFile(this.textFile(sha), gzipSync(JSON.stringify(texts))) }
  texts(sha: string): DsPageText[] | null { try { const t = JSON.parse(gunzipSync(readFileSync(this.textFile(sha)), { maxOutputLength: 64e6 }).toString('utf8')) as unknown; return Array.isArray(t) ? t as DsPageText[] : null } catch { return null } }

  /** Platz schaffen: zuerst weg müssen die PDFs, die am längsten niemand angesehen hat. Text und gelesene Werte bleiben, das PDF lässt sich wieder laden */
  private room(need: number): void {
    let list: { f: string; at: number; size: number }[]
    try { list = readdirSync(join(this.dir, 'pdf')).filter(f => f.endsWith('.pdf')).map(n => { const f = join(this.dir, 'pdf', n), s = statSync(f); return { f, at: s.mtimeMs, size: s.size } }) } catch { return }
    let sum = list.reduce((a, x) => a + x.size, 0) + need
    for (const x of list.sort((a, b) => a.at - b.at)) { if (sum <= this.max) return; rmSync(x.f, { force: true }); sum -= x.size }
  }
  usage(): { parts: number; sheets: number; bytes: number; max: number; dir: string } {
    let bytes = 0, sheets = 0
    for (const d of ['pdf', 'text', 'teile']) try { for (const n of readdirSync(join(this.dir, d))) { bytes += statSync(join(this.dir, d, n)).size; if (d === 'pdf') sheets++ } } catch { /* noch leer */ }
    return { parts: this.all().filter(r => r.state === 'da').length, sheets, bytes, max: this.max, dir: this.dir }
  }
  /** Falsches Blatt eines Bauteiltyps verwerfen: Es kommt für dieses Teil nicht wieder. PDF und Text gehen nur weg, wenn sie kein anderer benutzt */
  remove(key: string, why = 'Vom Nutzer entfernt.'): boolean {
    const r = this.get(key); if (!r || r.state !== 'da') return false
    this.put({ v: 1, key, mpn: r.mpn, ...(r.maker ? { maker: r.maker } : {}), ...(r.lcsc ? { lcsc: r.lcsc } : {}), state: 'fehlt', at: new Date().toISOString(), not: [...new Set([...(r.not ?? []), ...(r.sha ? [r.sha] : [])])].slice(-20), tried: [{ source: r.source ?? 'nutzer', url: r.url ?? '', why }] })
    if (r.sha && !this.all().some(x => x.sha === r.sha)) { rmSync(this.pdfFile(r.sha), { force: true }); rmSync(this.textFile(r.sha), { force: true }) }
    return true
  }
  clear(): void { for (const d of ['pdf', 'text', 'teile']) rmSync(join(this.dir, d), { recursive: true, force: true }); this.seen.clear() }
  ready(): boolean { try { mkdirSync(join(this.dir, 'teile'), { recursive: true }); return true } catch { return false } }
}
