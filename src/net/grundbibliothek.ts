// Grundbibliothek: kleine Bauteilbibliothek, die BoardLab mitliefert (resources/grundbibliothek, erzeugt mit
// tools/grundbibliothek.ts). Sie greift nur, wenn keine volle Bibliothek gefunden wird – damit „Neue Platine entwerfen",
// Bausteine, Prüfpunkte und Passermarken auch auf einem frischen Rechner ohne Zusatzdownload funktionieren.
// Nur für Node/Electron (Hauptprozess, MCP-Server, Vite-Plugin), nicht für die Oberfläche.
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** Ordnername unter resources/ (im Projekt) bzw. unter process.resourcesPath (installierte Anwendung). */
export const GRUND_DIR = 'grundbibliothek'
/** Kennzeichen-Datei im Wurzelordner der Grundbibliothek (Herkunft, Anzahl, Lizenz). */
export const GRUND_MARKER = 'grundbibliothek.json'

/** Ordner enthält einen Suchindex (volle Bibliothek oder Grundbibliothek). */
export const hasLibraryIndex = (dir: string) => !!dir && existsSync(join(dir, 'index', 'footprints.json')) && existsSync(join(dir, 'index', 'symbols.json'))
/** Ordner ist die mitgelieferte Grundbibliothek (nicht die volle Bibliothek). */
export const isGrundbibliothek = (dir: string) => !!dir && existsSync(join(dir, GRUND_MARKER))

/**
 * Ort der Grundbibliothek: in der installierten Anwendung process.resourcesPath/grundbibliothek (extraResources in
 * tools/dist.mjs), sonst <Projekt>/resources/grundbibliothek. projectRoots: Kandidaten für den Projektordner, je nach
 * Aufrufer (Quelltext unter src/…, gebündelt unter out/main, Vite-Konfiguration im Projektordner). '' = keine gefunden.
 */
export function findGrundbibliothek(...projectRoots: string[]): string {
  const res = (process as { resourcesPath?: string }).resourcesPath
  const cand = [...(res ? [join(res, GRUND_DIR)] : []), ...projectRoots.map(r => join(resolve(r), 'resources', GRUND_DIR))]
  return cand.find(d => hasLibraryIndex(d) && isGrundbibliothek(d)) ?? ''
}

/**
 * Ordner für das, was BoardLab neben der Bibliothek ablegt (Online-Zwischenspeicher, Datenblätter, eigene Bauteile,
 * Freerouting): bei der vollen Bibliothek wie bisher deren Ordner, bei der Grundbibliothek ein Ordner neben den
 * Einstellungen – die Grundbibliothek liegt im Programmordner, den jedes Update ersetzt.
 */
export const libraryDataDir = (libDir: string, settingsFile: string) => isGrundbibliothek(libDir) ? join(dirname(settingsFile), 'bibliothek-daten') : libDir
