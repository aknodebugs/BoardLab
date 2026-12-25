// Prüfungen für Anfragen, die bei BoardLab ankommen: Live-Brücke des Assistenten (assistant/live.ts), Entwicklungsserver
// (libPlugin.ts) und app://boardlab (main/index.ts). Ohne Electron, damit sie sich testen lassen (tests/ext.ts).
import { timingSafeEqual } from 'node:crypto'
import { statSync } from 'node:fs'
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { isAbsolute, join, relative } from 'node:path'

/** Inhalt einer Anfrage als Text. Ab max Bytes wird nichts mehr eingelesen: Fehler mit status 413, danach Verbindung schließen. */
export const readBody = (req: IncomingMessage, max: number) => new Promise<string>((resolve, reject) => {
  const parts: Buffer[] = []
  let size = 0
  req.on('data', (c: Buffer) => {
    if ((size += c.length) <= max) { parts.push(c); return }
    req.pause(); req.removeAllListeners('data'); parts.length = 0
    reject(Object.assign(new Error('Anfrage ist zu groß'), { status: 413 }))
  })
  req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
  req.on('error', reject)
})

/** Schlüssel vergleichen, ohne über die Dauer zu verraten, wie viele Zeichen stimmen. */
export const sameSecret = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

/** Liegt path unterhalb von dir? Rein rechnerisch, ohne die Platte anzufassen. */
export const isInside = (dir: string, path: string) => { const rel = relative(dir, path); return !!rel && !/^\.\.([\\/]|$)/.test(rel) && !isAbsolute(rel) }

/** Datei zu einem (kodierten) URL-Pfad innerhalb von dir; '' = gibt es dort nicht, liegt außerhalb oder ist kaputt kodiert. */
export function fileIn(dir: string, urlPath: string): string {
  try { const file = join(dir, decodeURIComponent(urlPath)); return isInside(dir, file) && statSync(file).isFile() ? file : '' } catch { return '' }
}

/**
 * Entwicklungsserver: Warum gehört die Anfrage nicht zur eigenen Seite? '' = in Ordnung. Jede Webseite im Browser darf
 * Anfragen an http://localhost schicken, auch wenn sie die Antwort nicht lesen kann – sie soll darüber weder Programme
 * eintragen und starten noch Adressen abrufen lassen. Host: gegen fremde Namen, die auf 127.0.0.1 zeigen.
 */
export function foreignRequest(method: string, h: IncomingHttpHeaders): string {
  const host = h.host ?? '', site = h['sec-fetch-site'], own = (o: string) => o === 'http://' + host || o === 'https://' + host
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return 'unbekannter Host'
  if ((site && site !== 'same-origin' && site !== 'none') || (h.origin && !own(h.origin))) return 'Anfrage von einer fremden Seite'
  if (method === 'GET' || method === 'HEAD') return ''
  if (method !== 'POST') return 'Methode nicht erlaubt'
  if (!h.origin) return 'Herkunft fehlt'
  // text/plain schickt fetch bei einem Text ohne eigene Angabe; die Typen von HTML-Formularen bleiben draußen
  return /^(application\/json|text\/plain)\s*(;|$)/i.test(h['content-type'] ?? '') ? '' : 'Inhaltstyp nicht erlaubt'
}
