// Fertigungspaket ohne Oberfläche: dasselbe wie FabExport im Renderer (Gerber, Bohr, IPC-356, gbrjob,
// BOM, CPL als ZIP, jede Lage zurückgelesen und verglichen), dazu Bestellampel und Preisschätzung.
// Läuft in reinem Node (MCP, Entwurfsablauf) – kein DOM, kein Dateizugriff; Speichern macht der Aufrufer.
import JSZip from 'jszip'
import type { Board } from '../model'
import { exportGerbers, fabBlockers, fabOptionsFor } from './gerber'
import { verifyFab, type LayerCheck } from './verify'
import { jlcBomCsv, jlcCplCsv } from './jlc'
import { orderCheck, type OrderResult } from './order'
import { priceEstimate, type PriceEstimate } from './price'
import { refillZones } from '../edit/pour'

/** board = die tatsächlich exportierte Platine (ggf. mit neu gefüllten Flächen); der Aufrufer sollte sie übernehmen. */
export interface FabPackage { ok: boolean; blockers: string[]; checks: LayerCheck[]; files: string[]; zip: Uint8Array; order: OrderResult; price: PriceEstimate; board: Board }

/** Dateinamensstamm wie in exportGerbers (Sonderzeichen, Leerzeichen, Pfadtrenner → '_'). */
export const fabBaseName = (name: string): string => name.replace(/[^\w.-]+/g, '_')

/** Grenzen der Rückleseprüfung: feiner als 0,01 mm sprengt das Raster, gröber als 1 mm prüft nichts mehr. */
const DX_MIN = 0.01, DX_MAX = 1

/** Neu füllen, wenn Vorgaben existieren und (a) eine Kupferfläche ungefüllt ist, (b) eine Vorgabe keine Füllung
 *  hat oder (c) die Platine seit dem Import geändert wurde – dann können die gespeicherten Füllungen veraltet sein
 *  (verschobene Bauteile/Bahnen → Kurzschluss). Ohne Vorgaben hilft Neufüllen nicht – dann bleibt die Sperre aus
 *  fabBlockers stehen, statt still zu exportieren. */
function needsRefill(board: Board): boolean {
  const pours = board.pours ?? []
  if (!pours.length) return false
  if (board.edited) return true
  if (board.zones.some(z => !z.filled && z.layer.endsWith('.Cu'))) return true
  const filled = new Set(board.zones.filter(z => z.pour !== undefined).map(z => z.pour))
  return pours.some((_, i) => !filled.has(i))
}

/**
 * Erzeugt und prüft die Fertigungsdaten. ok nur ohne Sperren und mit allen Lagen deckungsgleich.
 * dx = Rasterweite der Rückleseprüfung (Standard 0,05 mm wie im Renderer, erlaubt 0,01 … 1 mm); gröber = schneller.
 * qty = ganze Stückzahl ≥ 1 (Standard 5). Ungültige Werte werfen einen RangeError.
 */
export async function fabPackage(board: Board, o: { qty?: number; dx?: number } = {}): Promise<FabPackage> {
  const qty = o.qty ?? 5
  if (!Number.isInteger(qty) || qty < 1) throw new RangeError(`Stückzahl muss eine ganze Zahl ≥ 1 sein (erhalten: ${o.qty})`)
  const dx = o.dx ?? 0.05
  if (!Number.isFinite(dx) || dx < DX_MIN || dx > DX_MAX) throw new RangeError(`Rasterweite dx muss zwischen ${DX_MIN} und ${DX_MAX} mm liegen (erhalten: ${o.dx})`)
  // Ungefüllte oder veraltete Zonen würden falsch exportiert → vorher neu füllen statt abzulehnen.
  const b = needsRefill(board) ? refillZones(board).board : board
  const blockers = fabBlockers(b)
  // Ein Zeitstempel für alle Dateien: X2-Attribute, IPC-356, gbrjob und ZIP-Einträge.
  const date = new Date()
  const opts = { ...fabOptionsFor(b), date }
  const fab = exportGerbers(b, opts)
  const checks = verifyFab(b, fab, opts, dx)
  // Gleiche Namen und BOM-Präfix (UTF-8-BOM für Excel/JLC-Upload) wie im Renderer.
  const base = fabBaseName(b.name)
  const extra = [
    { name: `${base}_BOM_JLC.csv`, content: '\uFEFF' + jlcBomCsv(b) },
    { name: `${base}_CPL_JLC.csv`, content: '\uFEFF' + jlcCplCsv(b) },
  ]
  const zip = new JSZip()
  for (const f of [...fab, ...extra]) zip.file(f.name, f.content, { date })
  const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  const order = orderCheck(b, undefined, qty)
  const price = priceEstimate(b, qty)
  return {
    ok: blockers.length === 0 && checks.length > 0 && checks.every(c => c.ok),
    blockers, checks, files: [...fab, ...extra].map(f => f.name), zip: data, order, price, board: b,
  }
}
