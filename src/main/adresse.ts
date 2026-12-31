// Die Adresse für KI-Programme (httpAnschluss.ts) in mehreren BoardLab-Fenstern: Alle lesen dieselbe Datei, lauschen darf immer nur eines.
// Reines Node ohne Electron (tests/adresse.ts); die Anbindung an das Fenster steht in claudeIpc.ts.
//
// Was in der Datei steht, gilt. Jedes Fenster richtet sich danach und nicht umgekehrt:
//  – Geändert wird nur unter einer Sperre und vom Stand, der dann wirklich dasteht. So schaltet kein Fenster wieder ein, was ein anderes gerade
//    ausgeschaltet hat, weil es noch mit dem Öffnen beschäftigt war.
//  – Ein Server, der nicht oder nicht mehr zur Datei passt, wird geschlossen, bevor irgendetwas anderes geschieht.
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname } from 'node:path'
import { replaceFile } from '../net/heim'
import { newKey, type HttpAccess } from './httpAnschluss'

export interface Saved { on: boolean; port: number; key: string }
export interface Store { read: () => Saved; /** Vom jetzigen Stand aus ändern; null = nichts ändern. Zurück kommt, was geschrieben wurde. Wirft, wenn es nicht geht. */ change: (f: (now: Saved) => Saved | null) => Saved | null; /** was dem Nutzer dazu zu sagen ist; '' = nichts */ note?: () => string }
export interface AccessState { on: boolean; url: string; count: number; problem?: string }
export interface AccessHold {
  state: () => AccessState
  /** Adresse und Kennung des Servers in diesem Fenster; null = läuft hier nicht (mehr) */
  credentials: () => { url: string; key: string } | null
  turn: (how: 'an' | 'aus' | 'neu') => Promise<AccessState>
  /** fertig mit dem, was gerade läuft */ ready: Promise<unknown>
  /** läuft hier etwas, das vor dem Beenden geschlossen gehört? */ busy: () => boolean
  close: () => Promise<void>
}

const OFF: Saved = { on: false, port: 0, key: '' }
const nap = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? ''
/** So lange gilt eine Sperre (ms). Gehalten wird sie nur für einmal Lesen und Schreiben; älter ist sie nach einem Absturz liegengeblieben. Liegt ihre Zeit in der Zukunft, wurde die Uhr zurückgestellt: Auch dann hält sie niemand */
const LOCK_AGE = 10_000

export function savedIn(file: string): Store {
  let last: Saved = OFF
  // Lässt sich die Datei nicht ändern (Schreibschutz), gilt „aus“ trotzdem in jedem Fenster: Daneben steht, welche Kennung nicht mehr gilt
  const off = file + '.aus', markOf = (key: string) => createHash('sha256').update(key).digest('hex')
  const shut = (key: string) => { try { return !!key && readFileSync(off, 'utf8') === markOf(key) } catch { return false } }
  const locked = (e: unknown) => /^(EPERM|EACCES|EROFS)$/.test(codeOf(e))
  const parse = (): Saved => {
    const s = JSON.parse(readFileSync(file, 'utf8')) as Partial<Saved> | null, port = s?.port, key = typeof s?.key === 'string' && s.key.length >= 32 ? s.key : ''
    return { on: s?.on === true && !shut(key), port: Number.isInteger(port) && port! > 1023 && port! < 65536 ? port! : 0, key }
  }
  const read = (): Saved => {
    for (let i = 0; ; i++) try { return last = parse() } catch (e) {
      if (codeOf(e) === 'ENOENT') return last = OFF
      // Virenscanner, oder ein anderes Fenster tauscht gerade: „aus“ daraus zu lesen, würfe alle verbundenen Programme hinaus
      if (i >= 3) return last
      nap(10)
    }
  }
  return {
    read,
    note: () => { const s = read(); return !s.on && shut(s.key) ? `Ausgeschaltet, auch in den anderen Fenstern. Die Datei ${file} ist schreibgeschützt, darum steht es nur daneben. Zum Einschalten oder Erneuern erst den Schreibschutz aufheben (Rechtsklick, Eigenschaften).` : '' },
    change: f => {
      const lock = file + '.sperre'
      mkdirSync(dirname(file), { recursive: true })
      for (let i = 0; ; i++) try { closeSync(openSync(lock, 'wx')); break } catch (e) {
        if (!/^(EEXIST|EPERM|EACCES|EBUSY)$/.test(codeOf(e))) throw e
        try { if (Math.abs(Date.now() - statSync(lock).mtimeMs) > LOCK_AGE) { rmSync(lock, { recursive: true, force: true }); continue } } catch { /* gerade weg */ }
        if (i >= 40) throw codeOf(e) !== 'EEXIST' ? new Error(`Im Ordner ${dirname(file)} darf BoardLab nichts schreiben (${codeOf(e)}). Rechte oder Schreibschutz des Ordners prüfen.`) : new Error('Ein anderes BoardLab-Fenster ändert die Adresse gerade. Bitte gleich noch einmal versuchen.')
        nap(15)
      }
      try {
        const next = f(read()); if (!next) return next
        try { replaceFile(file, JSON.stringify(next)); try { rmSync(off, { force: true }) } catch { /* gilt nur für die alte Kennung */ } } catch (e) {
          if (!locked(e)) throw e
          if (next.on) throw new Error(`Die Datei ${basename(file)} ist schreibgeschützt, BoardLab kann die Adresse nicht speichern. Schreibschutz aufheben (Rechtsklick, Eigenschaften): ${file}`)
          replaceFile(off, markOf(next.key))
        }
        return last = next
      } finally { try { rmSync(lock, { force: true }) } catch { /* veraltet von selbst */ } }
    }
  }
}

/** So oft sieht ein Fenster nach, ob es die Adresse übernehmen oder abgeben muss (ms) */
const LOOK_MS = 5000
const BUSY = 'Die Adresse ist gerade belegt, meist von einem anderen BoardLab-Fenster. Dort läuft sie weiter; wird es geschlossen, übernimmt dieses Fenster sie von selbst. Sonst hilft „Neue Adresse und Kennung“.'
/**
 * Die eingeschaltete Adresse in diesem Fenster. Öffnen kann sie immer nur eines. Wird es geschlossen, übernimmt sie ein anderes, das
 * noch offen ist: Es sieht dafür regelmäßig nach. Hat ein anderes Fenster ausgeschaltet oder die Kennung erneuert, wird sie hier geschlossen.
 */
export function holdAccess(o: { store: Store; start: (s: Saved) => Promise<HttpAccess>; every?: number }): AccessHold {
  const { read, change } = o.store
  let access: HttpAccess | null = null, key = '', trouble = '', step: Promise<unknown> = Promise.resolve(), over = false, running = 0
  /** Ausgeschaltet, aber nicht gespeichert: Dann öffnet zumindest dieses Fenster nicht wieder */
  let shutHere = false
  const fits = (s: Saved) => !!access && s.on && s.key === key && s.port === access.port
  const state = (): AccessState => { const problem = trouble || o.store.note?.(); return { on: read().on, url: access?.url ?? '', count: access?.count() ?? 0, ...(problem ? { problem } : {}) } }
  const shut = async () => { const a = access; access = null; await a?.close() }
  const why = (e: unknown) => codeOf(e) === 'EADDRINUSE' ? BUSY : 'Die Adresse ließ sich nicht öffnen: ' + (e as Error).message

  /** Öffnen, was in der Datei steht. Bis der Server lauscht, kann sich dort alles geändert haben. */
  const open = async (s: Saved) => {
    let a: HttpAccess
    try { a = await o.start(s) } catch (e) { trouble = why(e); return }
    let mine = false; trouble = ''
    const still = (now: Saved) => now.on && now.key === s.key && now.port === s.port
    try { mine = !over && (a.port === s.port ? still(read()) : change(now => still(now) ? { ...now, port: a.port } : null) !== null) } catch (e) { trouble = why(e) }
    if (!mine) { await a.close(); return }
    access = a; key = s.key
  }
  /** Neuer Anschluss, neue Kennung. Gespeichert wird erst, was schon lauscht; bis dahin gilt die bisherige Adresse weiter. */
  const fresh = async (how: 'an' | 'neu') => {
    const s: Saved = { on: true, port: 0, key: newKey() }
    let a: HttpAccess
    try { a = await o.start(s) } catch (e) { trouble = why(e); return }
    let mine = false
    // Hat inzwischen ein anderes Fenster eingeschaltet, gilt dessen Adresse
    try { mine = !over && change(now => how === 'an' && now.on && now.key && now.port ? null : { ...s, port: a.port }) !== null } catch (e) { await a.close(); throw e }
    if (!mine) { await a.close(); if (!over) await open(read()); return }
    const old = access; access = a; key = s.key; trouble = ''
    await old?.close()
  }
  const look = async () => {
    if (over || shutHere) return
    let s = read()
    if (access && !fits(s)) { await shut(); s = read() }
    if (!s.on || !s.key) trouble = ''; else if (!access) await open(s)
  }
  /** Eins nach dem anderen: Zwei schnelle Klicks sollen nicht zwei Server öffnen */
  const queue = <T>(run: () => Promise<T>): Promise<T> => { running++; const r = step.then(run).finally(() => { running-- }); step = r.catch(() => undefined); return r }
  void queue(look).catch(() => undefined)
  let waiting = false
  const timer = setInterval(() => { if (!waiting) { waiting = true; void queue(look).catch(() => undefined).finally(() => { waiting = false }) } }, o.every ?? LOOK_MS); timer.unref()
  return {
    state, get ready() { return step }, busy: () => !!access || running > 0,
    credentials: () => access && fits(read()) ? { url: access.url, key } : null,
    turn: how => queue(async () => {
      if (over) return state()
      if (how === 'aus') {
        // Zu ist zu, auch wenn die Platte voll ist
        try { change(now => ({ ...now, on: false })); shutHere = false } catch (e) { shutHere = true; throw new Error(`${(e as Error).message} In diesem Fenster ist die Adresse aus. Ist noch ein BoardLab-Fenster offen, kann es sie übernehmen: dort auch ausschalten.`) } finally { trouble = ''; await shut() }
        return state()
      }
      if (how === 'an') change(now => now.key && now.port && !now.on ? { ...now, on: true } : null)
      shutHere = false
      const s = read()
      if (how === 'neu' || !s.key || !s.port) await fresh(how); else await look()
      return state()
    }),
    close: () => { over = true; clearInterval(timer); return queue(shut) }
  }
}
