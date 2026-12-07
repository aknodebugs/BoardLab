// Stellt den Bibliotheksordner (KiCad-Footprints, -Symbole, -3D-Modelle, Suchindex) im Entwicklungsserver unter /lib bereit.
// In der Desktop-Anwendung übernimmt das der Hauptprozess (src/main/index.ts).
// Ohne volle Bibliothek neben dem Projekt gilt die mitgelieferte Grundbibliothek (resources/grundbibliothek).
import type { Plugin } from 'vite'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { join, normalize, resolve, sep } from 'node:path'
import { defaultSettingsFile, handleExt } from './src/net/ext'
import { findGrundbibliothek, hasLibraryIndex, libraryDataDir } from './src/net/grundbibliothek'

export const libraryDir = () => {
  if (process.env.BOARDLAB_LIB) return resolve(process.env.BOARDLAB_LIB)
  const near = resolve(__dirname, '..', 'BoardLab-Bibliothek')
  return hasLibraryIndex(near) ? near : findGrundbibliothek(__dirname) || near
}

export function libraryPlugin(): Plugin {
  return {
    name: 'boardlab-library',
    configureServer(server) {
      server.middlewares.use('/ext', (req, res) => {
        const chunks: Buffer[] = []
        req.on('data', c => chunks.push(c as Buffer))
        req.on('end', async () => {
          const r = await handleExt(req.method ?? 'GET', req.url ?? '/', Buffer.concat(chunks).toString('utf8'), { libDir: libraryDataDir(libraryDir(), defaultSettingsFile()), settingsFile: defaultSettingsFile() })
          res.statusCode = r.status; res.setHeader('Content-Type', r.type); res.end(typeof r.body === 'string' ? r.body : Buffer.from(r.body))
        })
      })
      server.middlewares.use('/lib', (req, res) => {
        const dir = libraryDir()
        const file = normalize(join(dir, decodeURIComponent((req.url ?? '').split('?')[0])))
        if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) { res.statusCode = 404; res.end('Nicht gefunden'); return }
        res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream')
        createReadStream(file).pipe(res)
      })
    }
  }
}
