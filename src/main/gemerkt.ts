// Was sich die Oberfläche auf diesem Rechner merkt (Arbeitsmodus, Vorlieben, Eingaben zu Platinen, Firmware-Quelltext). Der Speicher des
// Browsers (localStorage) gehört immer nur einem Programm: Ein zweites BoardLab-Fenster ist ein zweites Programm, fand darin nichts und
// verlor beim Schließen alles, ohne Meldung. Darum liegt je Eintrag eine Datei im Datenordner, die alle Fenster lesen und schreiben.
// Verschiedene Einträge kommen sich nicht in die Quere, beim selben gilt der zuletzt geschriebene. Ohne Electron, für tests/gemerkt.ts.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { replaceFile } from '../net/heim'

/** v null = gelöscht. Der Vermerk bleibt eine Weile, damit der Eintrag nicht aus dem Browser-Speicher eines Fensters zurückkommt */
interface Item { k: string; v: string | null; t: number }
const KEY = /^boardlab:[^\u0000-\u001f]{1,300}$/, VALUE_MAX = 5e6, GONE_MAX = 90 * 24 * 3600e3
/** So viele Vermerke über Gelöschtes bleiben, die jüngsten. Richtwert: Gelesen wird alles vor dem ersten Bild, 5000 kosteten über 2 s */
const GONE_KEEP = 300
export class Gemerkt {
  private readonly due = new Map<string, string | null>(); private timer: NodeJS.Timeout | null = null
  constructor(private readonly dir: string, private readonly wait = 250) {}
  private file(k: string) { return join(this.dir, createHash('sha1').update(k).digest('hex').slice(0, 24) + '.json') }
  private read(file: string): Item | null { try { const x = JSON.parse(readFileSync(file, 'utf8')) as Item; return x && typeof x.k === 'string' && KEY.test(x.k) && (x.v === null || typeof x.v === 'string') && Number.isFinite(x.t) ? x : null } catch { return null } }
  /** Alle Einträge; null = gelöscht */
  all(now = Date.now()): Record<string, string | null> {
    const out: Record<string, string | null> = {}, gone: { f: string; x: Item }[] = []
    let names: string[] = []; try { names = readdirSync(this.dir) } catch { /* noch nichts gemerkt */ }
    for (const n of names) { if (!/^[0-9a-f]{24}\.json$/.test(n)) continue; const f = join(this.dir, n), x = this.read(f); if (!x) continue; if (x.v === null) gone.push({ f, x }); else out[x.k] = x.v }
    gone.sort((a, b) => b.x.t - a.x.t).forEach(({ f, x }, i) => {
      if (i < GONE_KEEP && now - x.t <= GONE_MAX) { out[x.k] = null; return }
      // noch einmal nachsehen: Ein anderes Fenster kann den Eintrag gerade neu geschrieben haben
      try { const y = this.read(f); if (y?.v === null) rmSync(f, { force: true }); else if (y) out[y.k] = y.v } catch { /* nächstes Mal */ }
    })
    for (const [k, v] of this.due) out[k] = v
    return out
  }
  /** Ein Eintrag, wie ihn vielleicht gerade ein anderes Fenster geschrieben hat; undefined = nie gemerkt */
  one(k: unknown): string | null | undefined { if (typeof k !== 'string' || !KEY.test(k)) return undefined; return this.due.has(k) ? this.due.get(k) : this.read(this.file(k))?.v }
  set(k: unknown, v: unknown): void {
    if (typeof k !== 'string' || !KEY.test(k) || v !== null && (typeof v !== 'string' || v.length > VALUE_MAX)) return
    // Beim Tippen kommt jeder Buchstabe: gesammelt schreiben
    this.due.set(k, v); this.timer ??= setTimeout(() => this.flush(), this.wait)
  }
  /** Ausstehendes schreiben, auch beim Beenden */
  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    for (const [k, v] of this.due) try { this.due.delete(k); replaceFile(this.file(k), JSON.stringify({ k, v, t: Date.now() } satisfies Item)) } catch (e) { console.error('Gemerktes schreiben:', e) }
  }
}
