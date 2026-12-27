// Hat ein BoardLab-Fenster diese Projektdatei offen? Dann soll Claude es dem Nutzer sagen: Sein Fenster zeigt noch den alten Stand.
import { readFileSync } from 'node:fs'
import { hostname, uptime, userInfo } from 'node:os'
import { judgeLock, lockFileOf } from '../main/lock'

export function openNote(file: string): { also_open?: string } {
  let raw: string | null = null; try { raw = readFileSync(lockFileOf(file), 'utf8') } catch { return {} }
  let user = ''; try { user = userInfo().username } catch { /* ohne Konto */ }
  const l = judgeLock(raw, { host: hostname(), user, pid: process.pid }, Date.now(), undefined, Date.now() - uptime() * 1000).foreign // Sperren von vor dem letzten Neustart zählen nicht: Die Prozessnummer gehört jetzt einem anderen Programm
  return l ? { also_open: `Die Datei ist auch in einem BoardLab-Fenster geöffnet${l.host.toLowerCase() === hostname().toLowerCase() ? '' : ` (auf ${l.host})`}. Dort steht noch der alte Stand: Der Nutzer soll sie neu öffnen, bevor er dort speichert.` } : {}
}
