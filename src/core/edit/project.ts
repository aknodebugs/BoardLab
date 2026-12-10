// BoardLab-Projektdatei (.boardlab): die Platine im eigenen Modell als JSON – damit Änderungen aus dem
// Layout-Editor gespeichert und wieder geöffnet werden können. Binärdaten (eingebettete STEP-Modelle) stehen als Base64 darin.
import type { Board } from '../model'
import { sanitizeChecks } from '../review/expect'
import { sanitizeWaivers } from '../review/waivers'
import { sanitizeDatasheets } from '../datasheet/store'
import { sanitizeFabCompare } from '../export/fabCompare'
import { sanitizeThermalMeasure } from '../thermal/measure'
import { sanitizeMates } from '../review/mate'

export const PROJECT_EXT = 'boardlab'
/**
 * Formatversion der Projektdatei. Nur erhöhen, wenn ältere BoardLab-Versionen eine neue Datei wirklich falsch lesen
 * würden – sie lehnen jede höhere Version ab. Zusätzliche Felder brauchen keine neue Version (ältere übergehen sie).
 */
const VERSION = 1
export const PROJECT_VERSION = VERSION

/** Projektdatei, wie sie gelesen wurde: Formatversion, BoardLab-Version, die sie geschrieben hat, und die Platine */
export interface ProjectDoc { boardlab: number; app?: string; board: Record<string, unknown> }
/** Umstellung einer Projektdatei auf die nächste Formatversion; Schlüssel = Ausgangsversion (n → n + 1) */
export type Migrations = Readonly<Record<number, (doc: ProjectDoc) => ProjectDoc>>
/** Alle Umstellungen alter Dateien, der Reihe nach angewandt – bisher keine (es gibt nur Version 1). */
export const MIGRATIONS: Migrations = {}

function toB64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s), out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** app: Version der schreibenden Anwendung (nur zur Auskunft, ältere Versionen übergehen das Feld) */
export function saveProject(board: Board, app?: string): string {
  // „boardlab" muss vorne stehen – isProject erkennt die Datei am Anfang
  return JSON.stringify({ boardlab: VERSION, ...(app ? { app } : {}), board }, (_k, v) => v instanceof Uint8Array ? { $u8: toB64(v) } : v)
}
export const isProject = (head: string) => /^﻿?\s*\{\s*"boardlab"\s*:/.test(head)

/** Stellt eine ältere Projektdatei Schritt für Schritt auf die Version target um. */
export function migrateProject(doc: ProjectDoc, migrations: Migrations = MIGRATIONS, target = VERSION): ProjectDoc {
  let d = doc
  while (d.boardlab < target) {
    const step = migrations[d.boardlab]
    if (!step) throw new Error(`Diese Projektdatei hat ein altes Format (${d.boardlab}), das sich nicht mehr umstellen lässt.`)
    const next = step(d)
    if (!next || typeof next.board !== 'object' || !next.board) throw new Error(`Die Umstellung der Projektdatei von Format ${d.boardlab} ist fehlgeschlagen.`)
    d = { ...next, boardlab: d.boardlab + 1 }
  }
  return d
}

export function loadProject(text: string, migrations: Migrations = MIGRATIONS): Board {
  let doc: Partial<ProjectDoc> | null
  try { doc = JSON.parse(text.replace(/^﻿/, ''), (_k, v) => v && typeof v === 'object' && typeof v.$u8 === 'string' ? fromB64(v.$u8) : v) }
  catch { throw new Error('Die Projektdatei ist beschädigt und lässt sich nicht lesen.') }
  if (!doc || typeof doc !== 'object' || typeof doc.boardlab !== 'number' || !Number.isInteger(doc.boardlab) || doc.boardlab < 0 || !doc.board || typeof doc.board !== 'object') throw new Error('Das ist keine BoardLab-Projektdatei.')
  if (doc.boardlab > VERSION) throw new Error(`Diese Projektdatei stammt aus einer neueren BoardLab-Version${typeof doc.app === 'string' ? ` (${doc.app})` : ''}. Bitte BoardLab aktualisieren.`)
  const b = migrateProject(doc as ProjectDoc, migrations).board as unknown as Board
  for (const k of ['copperLayers', 'tracks', 'vias', 'zones', 'footprints', 'nets', 'outline'] as const) if (!Array.isArray(b[k])) throw new Error(`Die Projektdatei ist unvollständig (${k} fehlt).`)
  // Prüfungen und Freigaben kamen mit 0.7.1 dazu: ältere Projekte haben sie nicht (bleibt leer), kaputte Einträge fallen weg
  const checks = sanitizeChecks(b.checks), waivers = sanitizeWaivers(b.waivers)
  if (checks) b.checks = checks; else delete b.checks
  if (waivers) b.waivers = waivers; else delete b.waivers
  // Datenblätter (0.7.1): ältere Projekte haben keine, kaputte Einträge fallen weg
  const datasheets = sanitizeDatasheets(b.datasheets)
  if (datasheets) b.datasheets = datasheets; else delete b.datasheets
  // Fertiger-Vergleich (0.7.1): eigene Preise, kaputte Einträge fallen weg
  const fabCompare = sanitizeFabCompare(b.fabCompare)
  if (fabCompare) b.fabCompare = fabCompare; else delete b.fabCompare
  // Wärme-Messpunkte und Steckverbinder zu anderen Platinen (0.7.3): ältere Projekte haben keine, kaputte Einträge fallen weg
  const tm = sanitizeThermalMeasure(b.thermalMeasure)
  if (tm) b.thermalMeasure = tm; else delete b.thermalMeasure
  const mates = sanitizeMates(b.mates)
  if (mates) b.mates = mates; else delete b.mates
  return b
}
