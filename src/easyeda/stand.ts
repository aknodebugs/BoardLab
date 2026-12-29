// Stand einer Platinendatei auf der Platte: Hat sich etwas geändert, und ist fertig geschrieben? Gemeinsam für Fenster (main/quelle.ts)
// und Werkzeuge (mcp/easyedaTools.ts). Ein EasyEDA-Projekt (.eprj3) ist ein Ordner, es zählen die Platinen- und Schaltplandateien darin.
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { dirname, join, normalize } from 'node:path'
import { homeDir } from '../net/heim'

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
export const isEasyProject = (path: string) => /\.eprj3$/i.test(path)
/** Mehr hat kein Projektordner; eine Grenze braucht es, weil der Ordner von jemand anderem stammen kann (dieselbe wie in eprj3.ts) */
const PROJECT_MAX = 800e6
const PART = /\.(epcb2|esch2)$/i
/** Fassung der Projektdateien: Ändert sie sich zwischen Holen und Zurückgeben, hat in EasyEDA jemand gearbeitet. Verknüpfungen zählen nicht, sie führen womöglich hinaus */
export function stateOf(path: string): string {
  const h = createHash('sha1'); let sum = 0
  const walk = (d: string, depth = 0) => {
    if (depth > 8 || !existsSync(d) || lstatSync(d).isSymbolicLink()) return
    for (const f of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const p = join(d, f.name); if (f.isDirectory()) { walk(p, depth + 1); continue }
      if (!f.isFile() || !PART.test(f.name)) continue
      if ((sum += statSync(p).size) > PROJECT_MAX) throw new Error('Der Projektordner ist zu groß (über 800 MB).'); h.update(p).update(readFileSync(p))
    }
  }
  for (const d of ['pcb', 'sch']) walk(join(dirname(path), d))
  return h.digest('hex')
}
/** Bis die Projektdateien ruhen: EasyEDA schreibt kurz nach dem Speichern noch */
export async function settled(path: string, ms = 6000): Promise<string> { let was = stateOf(path); for (const t0 = Date.now(); Date.now() - t0 < ms;) { await wait(350); const now = stateOf(path); if (now === was) return now; was = now } return was }

/** Ordner mit Runden und Sicherungen eines EasyEDA-Projekts */
export const dirOf = (path: string) => join(homeDir(), 'easyeda', createHash('sha1').update(normalize(path).toLowerCase()).digest('hex').slice(0, 16))

/** Gemerkte Stände der KI zu diesem Projekt, je Platine einer (mcp/easyedaTools.ts) */
export const kiFiles = (path: string): string[] => { try { return readdirSync(dirOf(path)).filter(f => /^stand(?:-[0-9a-f]+)?\.json$/.test(f)).map(f => join(dirOf(path), f)) } catch { return [] } }
/** Dateien neben einer KiCad-Platine, die zu ihr gehören */
const beside = (path: string) => /\.kicad_pcb$/i.test(path) ? ['.kicad_pro', '.kicad_dru'].map(e => path.replace(/\.kicad_pcb$/i, e)) : /\.eprj2?$/i.test(path) ? [path + '-wal'] : []
/** Billiger Stempel aus Zeit und Größe, ohne die Dateien zu lesen; '' = nicht da. Ob das Laufwerk antwortet, klärt der Aufrufer (main/erreichbar.ts) */
export async function stampOfSource(path: string): Promise<string> {
  const out: string[] = [], one = async (p: string) => { const s = await stat(p).catch(() => null); if (s) out.push(`${p}|${s.mtimeMs}|${s.size}`) }
  const walk = async (d: string, depth = 0): Promise<void> => {
    if (depth > 8 || out.length > 5000) return
    for (const f of await readdir(d, { withFileTypes: true }).catch(() => [])) { const p = join(d, f.name); if (f.isDirectory()) await walk(p, depth + 1); else if (f.isFile() && PART.test(f.name)) await one(p) }
  }
  if (isEasyProject(path)) { if (!await stat(path).catch(() => null)) return ''; for (const d of ['pcb', 'sch']) await walk(join(dirname(path), d)) }
  else { await one(path); if (!out.length) return ''; for (const p of beside(path)) await one(p) }
  return createHash('sha1').update(out.sort().join('\n')).digest('hex')
}
/** Stempel, sobald er zweimal hintereinander gleich ist: Vorher schreibt das andere Programm noch. '' = nicht da oder die ganze Zeit in Bewegung */
export async function quietStamp(path: string, ms = 8000, step = 400): Promise<string> {
  let was = await stampOfSource(path); for (const t0 = Date.now(); Date.now() - t0 < ms;) { await wait(step); const now = await stampOfSource(path); if (now && now === was) return now; was = now } return ''
}
