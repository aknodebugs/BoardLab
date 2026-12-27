// Automatische Sicherung auf der Platte (Desktop). Zwei Plätze:
//   'last'   der letzte ungespeicherte Stand des offenen Projekts (Auto-Sicherung, Schließen, Update)
//   'parked' ein beiseitegelegtes Projekt – z. B. während des Tutorials mit der Demo-Platine. Die Auto-Sicherung und das
//            Speichern (Löschen von 'last') berühren diesen Platz nicht; der nächste Start bietet ihn wie 'last' an.
// Zwei BoardLab-Fenster sind zwei Prozesse mit demselben Ordner: Jeder hat seinen eigenen Platz (stand-2, stand-3, …; openPlace). Was ein
// abgestürzter oder beendeter Prozess in einem Platz zurücklässt, findet der nächste Start.
// Dazu die Ablage: Projekte, an deren Stelle Claude ein anderes gesetzt hat, und Sicherungen, die dabei noch nicht zurückgeholt waren.
// Je Eintrag eine Datei; nichts darin wird überschrieben. Weg kommt ein Eintrag nur durch Zurückholen oder Verwerfen. Allein von
// Projekten, an denen nur Claude gearbeitet hat, bleiben höchstens SHELF_CLAUDE.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { uptime } from 'node:os'
import { basename, join } from 'node:path'
import { isProject } from '../core/edit/project'
import { alive } from '../net/heim'
import { cleanTemps, writeAtomic } from './atomic'

export type BackupSlot = 'last' | 'parked'
const FILE: Record<BackupSlot, string> = { last: 'stand', parked: 'geparkt' }
/** Unbekannte Angaben aus dem Renderer landen im gewohnten Platz */
export const slotOf = (v: unknown): BackupSlot => v === 'parked' ? 'parked' : 'last'

/** Je Platz der Reihe nach: Ein Löschen (Projekt gespeichert) darf eine noch laufende Sicherung nicht überholen – sie bliebe sonst stehen. */
const queue = new Map<string, Promise<unknown>>()
function inTurn<T>(dir: string, slot: BackupSlot, at: string, job: (base: string) => Promise<T>): Promise<T> {
  const base = join(dir, FILE[slot] + at), run = (queue.get(base) ?? Promise.resolve()).then(() => job(base))
  queue.set(base, run.catch(() => undefined))
  return run
}

export const writeBackup = (dir: string, slot: BackupSlot, name: string, text: string, at = ''): Promise<void> => inTurn(dir, slot, at, async base => {
  await retry(dir, slot, at)
  await mkdir(dir, { recursive: true })
  // erst vollständig schreiben, dann tauschen: nie eine halbe Datei, auch nicht mit zwei BoardLab-Fenstern
  await writeAtomic(base + '.boardlab', String(text))
  await writeAtomic(base + '.json', JSON.stringify({ name: String(name), time: Date.now() }))
})

export const readBackup = (dir: string, slot: BackupSlot, at = ''): Promise<{ name: string; time: number; text: string } | null> => inTurn(dir, slot, at, async base => {
  try {
    const text = await readFile(base + '.boardlab', 'utf8')
    if (!text) return null
    // Name und Zeit sind Beiwerk: Fehlen sie (Absturz zwischen den beiden Dateien), bleibt der Stand trotzdem erreichbar
    const meta = await readFile(base + '.json', 'utf8').then(t => JSON.parse(t) as { name?: unknown; time?: unknown } | null).catch(() => null)
    return {
      name: typeof meta?.name === 'string' && meta.name ? meta.name : 'Unbenanntes Projekt',
      time: typeof meta?.time === 'number' ? meta.time : (await stat(base + '.boardlab')).mtimeMs, text
    }
  } catch { return null }
})

/** Löscht nur diesen Platz – der andere bleibt */
export const clearBackup = (dir: string, slot: BackupSlot, at = ''): Promise<void> => inTurn(dir, slot, at, async base => {
  await retry(dir, slot, at)
  // Der Stand zuerst: Bricht es danach ab, bietet der nächste Start keinen verworfenen an. '.tmp' stammt von Fassungen bis 0.7.3
  for (const ext of ['.boardlab', '.json', '.tmp']) await rm(base + ext, { force: true })
  for (const ext of ['.boardlab', '.json']) await cleanTemps(base + ext)
})

// ---------- Ablage ----------
export interface ShelfItem { id: string; name: string; time: number; /** nur Claude hat daran gearbeitet */ claude: boolean; /** Die Datei ist beschädigt: Es gibt nichts zurückzuholen */ bad?: true; /** ohne Speichern verlassen: Der Nutzer wollte es nicht behalten, darum nur die jüngsten */ left?: true }
export const SHELF_CLAUDE = 5, SHELF_LEFT = 10
const ITEM = /^ablage-([0-9a-z]{6,30})\.boardlab$/
const itemFile = (dir: string, id: string) => { if (!/^[0-9a-z]{6,30}$/.test(id)) throw new Error('Diesen Eintrag gibt es nicht.'); return join(dir, 'ablage-' + id) }
const newId = () => Date.now().toString(36) + randomBytes(4).toString('hex')

/** Lässt sich der Stand lesen, und wie heißt er? Je Datei einmal nachgesehen: Die Dateien ändern sich nicht mehr */
const looked = new Map<string, { key: string; ok: boolean; name: string }>()
async function content(file: string): Promise<{ ok: boolean; name: string; time: number }> {
  const s = await stat(file).catch(() => null); if (!s) return { ok: false, name: '', time: 0 }
  const key = `${s.mtimeMs} ${s.size}`; let r = looked.get(file)
  if (r?.key !== key) {
    const text = await readFile(file, 'utf8').catch(() => null); r = { key, ok: false, name: '' }
    if (text && isProject(text.slice(0, 200))) try { const b = (JSON.parse(text.replace(/^\ufeff/, '')) as { board?: { name?: unknown } }).board; if (b && typeof b === 'object') { r.ok = true; if (typeof b.name === 'string') r.name = b.name } } catch { /* abgeschnitten */ }
    // gerade gesperrt oder Netz weg: beim nächsten Mal noch einmal
    if (text !== null) looked.set(file, r)
  }
  return { ok: r.ok, name: r.name, time: s.mtimeMs }
}
/** Einträge, der jüngste zuerst */
export async function shelf(dir: string): Promise<ShelfItem[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  const all = await Promise.all(names.flatMap(n => ITEM.exec(n)?.[1] ?? []).map(async id => {
    const base = itemFile(dir, id), m = await readFile(base + '.json', 'utf8').then(t => JSON.parse(t) as Partial<ShelfItem> | null).catch(() => null)
    const c = await content(base + '.boardlab'), name = typeof m?.name === 'string' && m.name ? m.name : c.name
    return { id, name: name || (c.ok ? 'Unbenanntes Projekt' : ''), time: typeof m?.time === 'number' ? m.time : c.time, claude: m?.claude === true, ...(m?.left === true ? { left: true as const } : {}), ...(c.ok ? {} : { bad: true as const }) }
  }))
  return all.sort((a, b) => b.time - a.time)
}
/** Rückgabe: Namen der Projekte von Claude, die dafür wegfielen (SHELF_CLAUDE) */
export async function shelve(dir: string, name: string, text: string, claude = false, left = false): Promise<string[]> {
  await mkdir(dir, { recursive: true })
  // Liegt genau dieser Stand schon da, bleibt es bei einem Eintrag. Was der Nutzer behalten wollte, wird dabei nicht zu Verzichtbarem
  const had = (await same(dir, text))[0]; if (had) { claude &&= had.claude; left &&= !!had.left }
  const base = itemFile(dir, had?.id ?? newId())
  if (!had) await writeAtomic(base + '.boardlab', text)
  await writeAtomic(base + '.json', JSON.stringify({ name, time: Date.now(), claude, ...(left ? { left } : {}) }))
  if (left) for (const x of (await shelf(dir)).filter(x => x.left).slice(SHELF_LEFT)) await dropShelf(dir, x.id)
  const gone = claude ? (await shelf(dir)).filter(x => x.claude).slice(SHELF_CLAUDE) : []
  for (const x of gone) await dropShelf(dir, x.id)
  return gone.flatMap(x => x.name || [])
}
export async function readShelf(dir: string, id: string): Promise<{ name: string; time: number; text: string } | null> {
  const text = await readFile(itemFile(dir, id) + '.boardlab', 'utf8').catch(() => ''), m = (await shelf(dir)).find(x => x.id === id)
  return text && m ? { name: m.name, time: m.time, text } : null
}
/** Einträge mit genau diesem Inhalt */
async function same(dir: string, text: string): Promise<ShelfItem[]> {
  const size = Buffer.byteLength(text), out: ShelfItem[] = []
  for (const x of await shelf(dir)) { const f = itemFile(dir, x.id) + '.boardlab'; if (!x.bad && (await stat(f).catch(() => null))?.size === size && await readFile(f, 'utf8').catch(() => '') === text) out.push(x) }
  return out
}
/** Dieser Stand ist wieder offen und als laufende Sicherung geschrieben: Dieselbe Arbeit nicht noch einmal anbieten */
export async function dropSame(dir: string, text: string): Promise<void> { for (const x of await same(dir, text)) await dropShelf(dir, x.id) }
export async function dropShelf(dir: string, id: string): Promise<void> { for (const ext of ['.boardlab', '.json']) await rm(itemFile(dir, id) + ext, { force: true }) }

// ---------- Fassungen vor dem Überschreiben (Claude speichert, oder der Nutzer überschreibt die Fassung eines anderen) ----------
// Strg+Z holt eine überschriebene Datei nicht zurück. Darum liegt die Fassung davor hier, nie neben dem Projekt.
export interface BeforeItem { id: string; name: string; time: number; /** Datei, in der sie stand */ file: string }
export const BEFORE_MAX = 10
const BEFORE = /^vorher-([0-9a-z]{6,30})\.boardlab$/
const beforeFile = (dir: string, id: string) => { if (!/^[0-9a-z]{6,30}$/.test(id)) throw new Error('Diesen Eintrag gibt es nicht.'); return join(dir, 'vorher-' + id) }
export async function befores(dir: string): Promise<BeforeItem[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  const all = await Promise.all(names.flatMap(n => BEFORE.exec(n)?.[1] ?? []).map(async id => {
    const base = beforeFile(dir, id), m = await readFile(base + '.json', 'utf8').then(t => JSON.parse(t) as Partial<BeforeItem> | null).catch(() => null)
    return { id, name: typeof m?.name === 'string' && m.name ? m.name : 'Unbenanntes Projekt', time: typeof m?.time === 'number' ? m.time : (await stat(base + '.boardlab').catch(() => null))?.mtimeMs ?? 0, file: typeof m?.file === 'string' ? m.file : '' }
  }))
  return all.sort((a, b) => b.time - a.time)
}
/** Bevor text in file kommt: die jetzige Fassung aufheben. Rückgabe: ob es eine andere gab. Fehler kommen als Ausnahme, dann darf nicht geschrieben werden */
export async function keepBefore(dir: string, file: string, text: string): Promise<boolean> {
  const old = await readFile(file).catch(e => { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e })
  if (!old?.length || old.equals(Buffer.from(text))) return false
  await mkdir(dir, { recursive: true })
  const base = beforeFile(dir, newId())
  await writeAtomic(base + '.boardlab', old); await writeAtomic(base + '.json', JSON.stringify({ name: basename(file).replace(/\.boardlab$/i, ''), time: Date.now(), file }))
  for (const x of (await befores(dir)).slice(BEFORE_MAX)) await dropBefore(dir, x.id).catch(() => undefined)
  return true
}
export async function readBefore(dir: string, id: string): Promise<{ name: string; time: number; text: string } | null> {
  const text = await readFile(beforeFile(dir, id) + '.boardlab', 'utf8').catch(() => ''), m = (await befores(dir)).find(x => x.id === id)
  return text && m ? { name: m.name, time: m.time, text } : null
}
export async function dropBefore(dir: string, id: string): Promise<void> { const base = beforeFile(dir, id); for (const ext of ['.boardlab', '.json']) await rm(base + ext, { force: true }) }

/** Konnte 'last' nicht in die Ablage: Vorher darf nichts den Platz überschreiben oder löschen */
const stuck = new Set<string>()
async function aside(dir: string, at: string, slot: BackupSlot = 'last') {
  const from = join(dir, FILE[slot] + at), to = itemFile(dir, newId())
  // Beiwerk zuerst: Bricht es dazwischen ab, liegt der Stand noch am alten Platz und wird dort angeboten
  await rename(from + '.json', to + '.json').catch(() => undefined)
  try { await rename(from + '.boardlab', to + '.boardlab') } catch (e) { await rename(to + '.json', from + '.json').catch(() => undefined); if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
}
async function retry(dir: string, slot: BackupSlot, at: string) { if (slot === 'last' && stuck.has(dir + '|' + at)) { await aside(dir, at); stuck.delete(dir + '|' + at) } }
/** Die Sicherung des letzten Stands, die noch niemand zurückgeholt hat, in die Ablage: Der Platz gehört jetzt einem anderen Projekt */
export const putAside = (dir: string, at = ''): Promise<void> => inTurn(dir, 'last', at, async () => { try { await aside(dir, at); stuck.delete(dir + '|' + at) } catch (e) { stuck.add(dir + '|' + at); throw e } })

// ---------- Platz je Prozess ----------
/** Sicherungsplatz dieses Prozesses; at = Endung der Dateinamen, der erste „-2“ */
export interface Place { readonly at: string; /** Hält ihn inzwischen ein anderer (der Rechner schlief), ab jetzt ein neuer */ check(): Promise<void>; close(): Promise<void>; closeSync(): void }
const BEAT = 60_000, mark = (dir: string, at: string) => join(dir, `stand${at}.lebt`)
/** Wem gehört der Platz? Nummern werden neu vergeben, darum zählen auch das letzte Lebenszeichen und ob der Rechner seitdem neu gestartet hat */
async function holder(file: string): Promise<{ id: string; lives: boolean } | null> {
  const s = await stat(file).catch(() => null); if (!s) return null
  let m: { pid?: unknown; id?: unknown } = {}; try { m = JSON.parse(await readFile(file, 'utf8')) } catch { /* halb geschrieben */ }
  const age = Date.now() - s.mtimeMs
  return { id: String(m.id ?? ''), lives: age < 2.5 * BEAT && s.mtimeMs > Date.now() - uptime() * 1000 && (typeof m.pid !== 'number' ? age < 5000 : alive(m.pid)) }
}
async function take(dir: string, at: string, id: string): Promise<boolean> {
  const f = mark(dir, at), mine = JSON.stringify({ pid: process.pid, id })
  for (let i = 0; i < 3; i++) {
    try { await writeFile(f, mine, { flag: 'wx' }); return true } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
    const h = await holder(f); if (!h) continue
    if (h.lives) return false
    // Verwaist: wegziehen statt löschen. War ein anderer schneller, gehört das Weggezogene ihm, und er bekommt es zurück
    const old = `${f}.${randomBytes(4).toString('hex')}`; try { await rename(f, old) } catch { continue }
    const was = await holder(old)
    if (was && was.id !== h.id) { await rename(old, f).catch(() => undefined); return false }
    await rm(old, { force: true })
  }
  return false
}
/**
 * Der Platz ohne Endung (stand, geparkt) gehört den Fassungen bis 0.8.1, die vielleicht gerade daneben laufen und keine Plätze kennen:
 * Er wird nur gelesen. Was darin liegt, kommt einmal als Kopie herüber; alt.json merkt sich, was schon geholt ist.
 */
async function fromOld(dir: string, at: string, id: string) {
  const seen = join(dir, 'alt.json')
  if (!await take(dir, '-alt', id)) return
  try {
    const had = await readFile(seen, 'utf8').then(t => JSON.parse(t) as Partial<Record<BackupSlot, string>>).catch(() => ({} as Partial<Record<BackupSlot, string>>))
    for (const slot of ['last', 'parked'] as const) {
      const b = await readBackup(dir, slot); if (!b) continue
      const hash = createHash('sha1').update(b.text).digest('hex'); if (had?.[slot] === hash) continue
      const to = await readBackup(dir, slot, at) ? itemFile(dir, newId()) : join(dir, FILE[slot] + at)
      await writeAtomic(to + '.boardlab', b.text); await writeAtomic(to + '.json', JSON.stringify({ name: b.name, time: b.time }))
      had[slot] = hash; await writeAtomic(seen, JSON.stringify(had))
    }
  } finally { await rm(mark(dir, '-alt'), { force: true }) }
}
/**
 * Beim Start: den ersten freien Platz nehmen. Was dort liegt, bietet die Startseite wie immer an; Sicherungen in anderen verwaisten
 * Plätzen kommen in die Ablage. Lässt sich der Ordner nicht beschreiben, gilt der erste.
 */
export async function openPlace(dir: string): Promise<Place> {
  const id = randomBytes(8).toString('hex'); let at = '-2', held = false, shut = false
  const claim = async (later = false) => {
    await mkdir(dir, { recursive: true })
    if (later && await take(dir, at, id)) { held = true; return }
    for (let n = 2; n < 100; n++) {
      const a = `-${n}`
      // im laufenden Betrieb nur ein leerer Platz: Eine Sicherung darin hat noch niemand angeboten bekommen
      if (later && Object.values(FILE).some(f => existsSync(join(dir, f + a + '.boardlab')))) continue
      if (await take(dir, a, id)) { at = a; held = true; return }
    }
  }
  const mine = () => { try { return (JSON.parse(readFileSync(mark(dir, at), 'utf8')) as { id?: unknown }).id === id } catch { return false } }
  await claim().catch(e => console.error('Sicherungsplatz:', e))
  if (held) for (const n of await readdir(dir).catch(() => [] as string[])) {
    const m = /^(stand|geparkt)(-\d{1,2})\.boardlab$/.exec(n); if (!m || m[2] === at) continue
    try { if (await take(dir, m[2], id)) { try { await aside(dir, m[2], m[1] === 'stand' ? 'last' : 'parked') } finally { await rm(mark(dir, m[2]), { force: true }) } } } catch (e) { console.error('Verwaiste Sicherung:', e) }
  }
  if (held) await fromOld(dir, at, id).catch(e => console.error('Sicherung einer früheren Version:', e))
  const beat = setInterval(() => { if (held && mine()) void utimes(mark(dir, at), new Date(), new Date()).catch(() => undefined) }, BEAT); beat.unref()
  return {
    get at() { return at },
    async check() { if (shut || held && mine()) return; held = false; await claim(true).catch(() => undefined) },
    async close() { shut = true; clearInterval(beat); if (held && mine()) await rm(mark(dir, at), { force: true }).catch(() => undefined); held = false },
    closeSync() { shut = true; clearInterval(beat); if (held && mine()) try { rmSync(mark(dir, at), { force: true }) } catch { /* bleibt liegen und gilt als verwaist */ } held = false }
  }
}
/** Ändert ein anderes Fenster die Ablage, soll es dieses erfahren. Nachsehen statt fs.watch: Das bricht unter Windows bei manchen Pfaden das ganze Programm ab */
export function watchShelf(dir: string, changed: () => void, ms = 2000): () => void {
  const look = async () => (await readdir(dir).catch(() => [] as string[])).filter(n => ITEM.test(n)).sort().join()
  let was: string | null = null, busy = false
  const t = setInterval(() => { if (busy) return; busy = true; void look().then(now => { if (was !== null && now !== was) changed(); was = now }).finally(() => { busy = false }) }, ms); t.unref()
  void look().then(now => { was ??= now })
  return () => clearInterval(t)
}
