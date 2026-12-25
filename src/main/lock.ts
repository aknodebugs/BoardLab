// Sperrdatei neben einem geöffneten Projekt (wie „~$Datei" bei Office): Wer dieselbe .boardlab-Datei auf dem
// Netzlaufwerk ein zweites Mal öffnet, sieht, wer sie schon offen hat. Sie verhindert nichts – sie warnt nur.
// Reine Node-Funktionen ohne Electron, damit sie sich testen lassen (tests/project.ts).
// Anlegen, Prüfen und Auffrischen laufen asynchron (ein hängendes Netzlaufwerk blockiert das Programm nicht);
// synchron ist nur die Freigabe beim Beenden.
import { readFileSync, unlinkSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { uptime } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { imageOf } from '../net/programs'

/**
 * Inhalt der Sperrdatei. since: letztes Lebenszeichen (Anlegen, Speichern, stündliches Auffrischen) – daran wird das
 * Alter gemessen. opened: seit wann die Datei offen ist (für den Hinweis). exe: Programmdatei zur Prozessnummer.
 * Die beiden letzten fehlen in Sperren älterer Fassungen.
 */
export interface LockInfo { host: string; user: string; pid: number; since: number; opened?: number; exe?: string }
/** Wer sperrt: dieser Rechner, Benutzer und Prozess */
export interface LockOwner { host: string; user: string; pid: number }
/** Sperren ohne Lebenszeichen seit dieser Zeit gelten als liegengeblieben (Absturz, Netz weg beim Beenden) */
export const LOCK_MAX_AGE = 24 * 3600 * 1000
/** So oft frischt ein laufendes BoardLab seine Sperre auf */
export const LOCK_REFRESH = 3600 * 1000

export const lockFileOf = (file: string) => join(dirname(file), '.~' + basename(file) + '.lock')

/** Läuft der Prozess auf diesem Rechner noch? (EPERM: läuft, gehört aber jemand anderem) */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

/** Liest den Inhalt einer Sperrdatei; alles Unbrauchbare gilt als keine Sperre. */
export function parseLock(raw: string | null): LockInfo | null {
  if (!raw) return null
  try {
    const j = JSON.parse(raw.replace(/^﻿/, '')) as Partial<LockInfo>
    if (!j || typeof j.host !== 'string' || !j.host || typeof j.pid !== 'number' || typeof j.since !== 'number' || !Number.isFinite(j.since)) return null
    const l: LockInfo = { host: j.host, user: typeof j.user === 'string' ? j.user : '', pid: j.pid, since: j.since }
    if (typeof j.opened === 'number' && Number.isFinite(j.opened)) l.opened = j.opened
    if (typeof j.exe === 'string' && j.exe) l.exe = j.exe
    return l
  } catch { return null }
}

const sameHost = (l: LockInfo, me: LockOwner) => l.host.toLowerCase() === me.host.toLowerCase()
/** Gehört die Sperre genau diesem Prozess auf diesem Rechner? */
const isMine = (l: LockInfo, me: LockOwner) => sameHost(l, me) && l.pid === me.pid

/**
 * Darf die vorhandene Sperre übernommen werden? Nein nur bei einer fremden, frischen Sperre: anderer Rechner, oder
 * dieser Rechner mit einem anderen, noch laufenden Prozess – und mit einem Lebenszeichen in den letzten 24 h. Keine,
 * kaputte, eigene und veraltete Sperren werden übernommen. boot: seit wann dieser Rechner läuft (ms) – eine ältere
 * Sperre von ihm hat kein laufendes Programm mehr, auch wenn ihre Prozessnummer inzwischen neu vergeben ist.
 */
export function judgeLock(raw: string | null, me: LockOwner, now: number, alive: (pid: number) => boolean = pidAlive, boot = 0): { take: boolean; foreign: LockInfo | null } {
  const l = parseLock(raw)
  if (!l) return { take: true, foreign: null }
  if (now - l.since > LOCK_MAX_AGE) return { take: true, foreign: null }
  // zwei Minuten Spielraum: Die Uhr kann nach dem Start noch gestellt worden sein
  if (sameHost(l, me) && (l.pid === me.pid || !alive(l.pid) || l.since < boot - 120000)) return { take: true, foreign: null }
  return { take: false, foreign: l }
}

const readOr = (f: string): Promise<string | null> => readFile(f, 'utf8').catch(() => null)
/** Angaben über diesen Rechner, in den Tests nachgestellt: seit wann er läuft, welches Programm hinter einer Prozessnummer steckt, Wartezeit vor dem Gegenlesen (ms) */
export interface LockProbe { boot?: number; image?: (pid: number) => Promise<string | null>; wait?: number }

/** Fremde, frische Sperre in raw. Auf diesem Rechner zählt sie nur, wenn die Prozessnummer noch zu BoardLab gehört: Windows vergibt sie nach einem Absturz neu. */
async function foreignIn(raw: string | null, me: LockOwner, now: number, alive: (pid: number) => boolean, o: LockProbe): Promise<LockInfo | null> {
  const l = judgeLock(raw, me, now, alive, o.boot ?? Date.now() - uptime() * 1000).foreign
  if (!l?.exe || !sameHost(l, me)) return l
  const image = await (o.image ?? imageOf)(l.pid)
  return image === null || image.toLowerCase() === l.exe.toLowerCase() ? l : null
}

/**
 * Sperre für file anlegen oder übernehmen. held: die Sperre gehört jetzt uns. foreign: jemand anderes hat die Datei
 * offen (die Sperre bleibt seine). Fehler beim Schreiben (Schreibschutz, Netz weg, Ordner fehlt) gehen still durch.
 */
export async function acquireLock(file: string, me: LockOwner, now = Date.now(), alive: (pid: number) => boolean = pidAlive, o: LockProbe = {}): Promise<{ held: boolean; foreign: LockInfo | null }> {
  const lf = lockFileOf(file)
  for (let attempt = 0; attempt < 4; attempt++) {
    const raw = await readOr(lf), foreign = await foreignIn(raw, me, now, alive, o)
    if (foreign) return { held: false, foreign }
    // die eigene, noch frische Sperre (dieselbe Datei erneut übernommen) behält ihren Öffnungszeitpunkt
    const old = parseLock(raw), again = !!old && isMine(old, me)
    const opened = again && now - old.since <= LOCK_MAX_AGE ? old.opened ?? old.since : now
    const mine = JSON.stringify({ host: me.host, user: me.user, pid: me.pid, since: now, opened, exe: basename(process.execPath) } satisfies LockInfo)
    // Eine liegengebliebene übernehmen vielleicht zwei Rechner zugleich: nur, solange sie noch dieselbe ist …
    const takeover = raw !== null && !again
    if (takeover && await readOr(lf) !== raw) continue
    try {
      // Gibt es noch keine, nur neu anlegen (wx): legen zwei Rechner gleichzeitig an, gewinnt einer, der andere liest nach
      await writeFile(lf, mine, { encoding: 'utf8', flag: raw === null ? 'wx' : 'w' })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
      return { held: false, foreign: null }
    }
    if (!takeover) return { held: true, foreign: null }
    // … und danach gegenlesen: Der letzte Schreiber behält sie, der andere sieht dessen Sperre und meldet sie
    await new Promise(r => setTimeout(r, o.wait ?? 200))
    const seen = await readOr(lf)
    if (seen === mine || seen === null) return { held: true, foreign: null }
  }
  return { held: false, foreign: null }
}

/**
 * Lebenszeichen: since der eigenen Sperre auf jetzt setzen (beim Speichern und etwa stündlich), damit ein anderer
 * Rechner sie nicht nach 24 h als liegengeblieben übernimmt. Nur, wenn die Datei noch die eigene Sperre enthält
 * (Rechner und Prozess gleich) – eine fremde, fehlende oder kaputte bleibt unangetastet. Rückgabe: Die Sperre ist
 * noch unsere. Fehler beim Schreiben gehen still durch.
 */
export async function refreshLock(file: string, me: LockOwner, now = Date.now()): Promise<boolean> {
  const lf = lockFileOf(file), l = parseLock(await readOr(lf))
  if (!l || !isMine(l, me)) return false
  const next: LockInfo = { ...l, since: now, opened: l.opened ?? l.since }
  try { await writeFile(lf, JSON.stringify(next), 'utf8') } catch { /* Netz weg oder schreibgeschützt: beim nächsten Mal */ }
  return true
}

/** Hat jemand anderes file gerade offen (fremde, frische Sperre)? Für die Rückfrage vor dem Überschreiben. */
export async function foreignLock(file: string, me: LockOwner, now = Date.now(), alive: (pid: number) => boolean = pidAlive, o: LockProbe = {}): Promise<LockInfo | null> {
  return foreignIn(await readOr(lockFileOf(file)), me, now, alive, o)
}

/** Eigene Sperre löschen; fremde bleiben, Fehler gehen still durch. */
export async function releaseLock(file: string, me: LockOwner): Promise<void> {
  const lf = lockFileOf(file), l = parseLock(await readOr(lf))
  if (!l || !isMine(l, me)) return
  await unlink(lf).catch(() => { /* Netz weg oder schreibgeschützt: bleibt liegen und veraltet */ })
}

/** Wie releaseLock, aber synchron – nur für das Beenden des Programms, wo nichts Asynchrones mehr fertig wird. */
export function releaseLockSync(file: string, me: LockOwner): void {
  const lf = lockFileOf(file)
  let raw: string | null = null
  try { raw = readFileSync(lf, 'utf8') } catch { return }
  const l = parseLock(raw)
  if (!l || !isMine(l, me)) return
  try { unlinkSync(lf) } catch { /* Netz weg oder schreibgeschützt: bleibt liegen und veraltet */ }
}
