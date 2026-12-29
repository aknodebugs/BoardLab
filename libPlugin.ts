// Stellt den Bibliotheksordner (KiCad-Footprints, -Symbole, -3D-Modelle, Suchindex) im Entwicklungsserver unter /lib bereit.
// In der Desktop-Anwendung übernimmt das der Hauptprozess (src/main/index.ts).
// Ohne volle Bibliothek neben dem Projekt gilt die mitgelieferte Grundbibliothek (resources/grundbibliothek).
import type { Connect, Plugin } from 'vite'
import { createReadStream } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { pipeline } from 'node:stream'
import { handleExt } from './src/net/ext'
import { findGrundbibliothek, hasLibraryIndex, libraryDataDir } from './src/net/grundbibliothek'
import { fileIn, foreignRequest, readBody } from './src/net/incoming'
import { shareSwitch } from './src/net/offline'
import { defaultSettingsFile } from './src/net/settings'

export const libraryDir = () => {
  if (process.env.BOARDLAB_LIB) return resolve(process.env.BOARDLAB_LIB)
  const near = resolve(__dirname, '..', 'BoardLab-Bibliothek')
  return hasLibraryIndex(near) ? near : findGrundbibliothek(__dirname) || near
}

const end = (res: ServerResponse, status: number, text: string) => { res.statusCode = status; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(text) }

/**
 * Die beiden Wege des Entwicklungsservers: /ext (Online-Bauteile, Einstellungen, Autorouter) und /lib (Bibliothek).
 * Beide antworten nur der eigenen Seite. settingsFile und lib sind nur für Tests anders.
 */
export function libraryRoutes(o: { settingsFile?: string; lib?: () => string } = {}): { ext: Connect.NextHandleFunction; lib: Connect.NextHandleFunction } {
  const settingsFile = o.settingsFile ?? defaultSettingsFile(), lib = o.lib ?? libraryDir
  shareSwitch(settingsFile)
  const own = (handle: (req: Connect.IncomingMessage, res: ServerResponse) => Promise<void> | void): Connect.NextHandleFunction => (req, res) => {
    const why = foreignRequest(req.method ?? 'GET', req.headers)
    if (why) { end(res, 403, 'Nicht erlaubt: ' + why); return }
    void (async () => { await handle(req, res) })().catch((e: Error & { status?: number }) => {
      if (res.headersSent) { res.destroy(); return }
      if (e.status === 413) res.setHeader('Connection', 'close')
      end(res, e.status ?? 500, e.message)
    })
  }
  return {
    ext: own(async (req, res) => {
      const body = req.method === 'POST' ? await readBody(req, 64e6) : ''
      const r = await handleExt(req.method ?? 'GET', req.url ?? '/', body, { libDir: libraryDataDir(lib(), settingsFile), settingsFile })
      res.statusCode = r.status; res.setHeader('Content-Type', r.type); res.end(typeof r.body === 'string' ? r.body : Buffer.from(r.body))
    }),
    lib: own((req, res) => {
      const file = fileIn(lib(), (req.url ?? '').split('?')[0])
      if (!file) { end(res, 404, 'Nicht gefunden'); return }
      res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream')
      // bricht das Lesen ab (Netzlaufwerk weg), endet nur diese Antwort, nicht der Entwicklungsserver
      pipeline(createReadStream(file), res, () => undefined)
    })
  }
}

/** Der Entwicklungsserver braucht Skripte in der Seite (Nachladen geänderter React-Teile) und eine WebSocket-Verbindung – die gebaute Seite beides nicht. */
export const devPolicy = (html: string) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("connect-src 'self'", "connect-src 'self' ws:")

export function libraryPlugin(): Plugin {
  return {
    name: 'boardlab-library',
    transformIndexHtml: (html, ctx) => ctx.server ? devPolicy(html) : html,
    configureServer(server) {
      const r = libraryRoutes()
      server.middlewares.use('/ext', r.ext)
      server.middlewares.use('/lib', r.lib)
    }
  }
}
