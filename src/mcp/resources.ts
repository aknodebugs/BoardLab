// Mitgelieferte Dateien (Grundbibliothek, Beispielplatine) – an einer Stelle gesucht, damit der Server aus dem Quelltext,
// aus dem gebündelten Programm und als einzelne Datei im Claude-Paket dieselben findet. Die Rechenkerne stecken im Code.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Ordner dieser Datei: im Quelltext src/mcp, gebündelt der Ordner der Bündeldatei (auch als CommonJS, dort fehlt import.meta.url) */
export const HERE = (() => {
  try { if (import.meta.url) return dirname(fileURLToPath(import.meta.url)) } catch { /* CommonJS-Bündel */ }
  return process.argv[1] ? dirname(resolve(process.argv[1])) : process.cwd()
})()

/** Was der Server neben sich braucht: Name im Ordner → woran man ihn erkennt */
export const RESOURCES = {
  /** kleine Bauteilbibliothek (Ordner mit index/symbols.json) */
  library: { name: 'grundbibliothek', probe: 'grundbibliothek/index/symbols.json' },
  /** Beispielplatine für open_project mit path "demo" */
  demo: { name: 'demo.kicad_pcb', probe: 'demo.kicad_pcb' },
  /** weitere Beispielplatinen (path "demo <name>", src/core/demos.ts) */
  demos: { name: 'demos', probe: 'demos/steuerung.boardlab.gz' },
  /** Geometrie-Bibliothek für das Gehäuse (manifold-3d); aus dem Quelltext gestartet kommt sie aus node_modules */
  geometry: { name: 'manifold.wasm', probe: 'manifold.wasm' }
} as const

/** Ordner, in denen gesucht wird – BOARDLAB_RESOURCES zuerst, dann neben der Bündeldatei, dann der Programm- bzw. Projektordner */
export function resourceDirs(): string[] {
  const own = process.env.BOARDLAB_RESOURCES, res = (process as { resourcesPath?: string }).resourcesPath
  return [
    ...(own ? [resolve(own)] : []), join(HERE, 'resources'), HERE, ...(res ? [res] : []), join(HERE, '..', 'resources'), join(HERE, '..'), join(HERE, '..', '..', 'resources'), join(HERE, '..', '..'), join(HERE, '..', 'renderer', 'public'),
    // BoardLab.exe als reine Node-Laufzeit (ELECTRON_RUN_AS_NODE) kennt resourcesPath nicht
    ...(process.versions.electron ? [join(dirname(process.execPath), 'resources')] : [])
  ]
}
/** Pfad einer mitgelieferten Datei; '' = nicht dabei */
export function resourcePath(what: keyof typeof RESOURCES): string {
  const r = RESOURCES[what], dir = resourceDirs().find(d => existsSync(join(d, r.probe)))
  return dir ? join(dir, r.name) : ''
}

declare const __BOARDLAB_VERSION__: string | undefined
/** Programmversion: beim Bündeln eingesetzt (define __BOARDLAB_VERSION__), sonst aus der package.json des Projekts */
export function appVersion(): string {
  if (typeof __BOARDLAB_VERSION__ === 'string' && __BOARDLAB_VERSION__) return __BOARDLAB_VERSION__
  for (const d of [join(HERE, '..', '..'), join(HERE, '..'), HERE]) try {
    const p = JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')) as { name?: string; version?: string }
    if (p.name === 'boardlab' && p.version) return p.version
  } catch { /* nächster Ort */ }
  return '0.0.0'
}
