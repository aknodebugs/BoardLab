// Gibt es die Datei, und antwortet das Laufwerk überhaupt? existsSync auf einer Netzfreigabe, die nicht antwortet, hält das ganze
// Programm an, bis Windows aufgibt (gemessen 42 s): Das Fenster erschien so lange gar nicht. Ohne Electron, für tests/lastFolder.ts.
import { stat } from 'node:fs/promises'
import { join, parse, resolve } from 'node:path'

const look = (p: string) => stat(p).then(() => true, () => false)
/** Laufwerke, deren Antwort noch aussteht. Jede wartende Nachfrage belegt einen der vier Dateizugriffe des Programms, darum je Laufwerk nur eine */
const open = new Map<string, { p: Promise<boolean>; since: number }>()
/** true = da, false = nicht da, null = keine Antwort in der Frist */
export async function isThere(path: string, ms = 1000, ask: (p: string) => Promise<boolean> = look): Promise<boolean | null> {
  const root = parse(resolve(path)).root.toLowerCase()
  const wait = ({ p, since }: { p: Promise<boolean>; since: number }) => { let t: NodeJS.Timeout; return Promise.race([p, new Promise<null>(r => { t = setTimeout(() => r(null), Math.max(0, since + ms - performance.now())) })]).finally(() => clearTimeout(t)) }
  for (let busy = open.get(root); busy; busy = open.get(root)) if (await wait(busy) === null) return null
  const now = { p: ask(path), since: performance.now() }; open.set(root, now); void now.p.finally(() => { if (open.get(root) === now) open.delete(root) })
  return wait(now)
}

const INDEX = join('index', 'footprints.json')
/** Der Ort der Bauteilbibliothek; waiting = eingestellter Ordner, der gerade nicht antwortet: Bis dahin gilt dir */
export interface LibraryPlace { dir: string; remember?: boolean; waiting?: string }
/** fixed: BOARDLAB_LIB; saved: gemerkter Ordner; usual: übliche Orte, der letzte ist der Vorschlag; grund: mitgelieferte Grundbibliothek ('' = keine) */
export async function findLibraryPlace(o: { fixed?: string; saved: string; usual: string[]; grund: string }, there: (p: string) => Promise<boolean | null> = isThere): Promise<LibraryPlace> {
  const rest = o.usual.at(-1)!
  if (o.fixed) return await there(o.fixed) === null ? { dir: o.grund || rest, waiting: o.fixed } : { dir: o.fixed }
  const has = o.saved ? await there(join(o.saved, INDEX)) : false
  if (has) return { dir: o.saved }
  for (const d of o.usual) if (d !== o.saved && await there(join(d, INDEX))) return has === null ? { dir: d, waiting: o.saved } : { dir: d, remember: true }
  return has === null ? { dir: o.grund || rest, waiting: o.saved } : { dir: o.grund || o.saved || rest }
}
export const libraryIndexOf = (dir: string) => join(dir, INDEX)
