// Automatische 3D-Modellsuche für Bauteile ohne Modell (z. B. aus EasyEDA Pro eingelesen) – ohne Knopfdruck.
// Reihenfolge: eigene und eingebettete Modelle bleiben unberührt; sonst das Modell des Herstellerteils über die LCSC-Nummer
// (EasyEDA), sonst die KiCad-Bauform mit denselben Pads (offline), sonst der erzeugte Körper. Ohne LCSC-Nummer wird sie über
// die Hersteller-Teilenummer gesucht (nur bei eindeutigem Treffer). Ein Modell gilt nur, wenn seine Pads auf die des Bauteils
// passen (padFit.ts) – lieber ein erzeugter Körper als ein schief sitzendes Modell.
import type { Board, Footprint, ModelRef } from '@core/model'
import { matchEasyedaModel, parseJlcSearch } from '@core/library/online'
import { api, lcscPart } from './partSource'

export type ModelSource = 'easyeda' | 'kicad' | 'none'
export interface AutoModel { model: ModelRef | null; src: ModelSource; detail: string; lcsc?: string; retry?: boolean }

/** Gleiche Bauform, gleiche Nummern → gleiches Ergebnis; so wird je Bauteiltyp nur einmal gesucht. */
export const autoKey = (f: Footprint) => [f.lib, f.props.LCSC ?? '', f.props.MPN ?? '', f.pads.length].join('|')

/** Modelle, die diese Suche eingetragen hat – nur die darf sie später durch ein besseres ersetzen. */
const autoSet = new WeakSet<ModelRef>()
const isAuto = (f: Footprint) => f.models.length === 1 && autoSet.has(f.models[0])

/** Bauteile, für die gesucht wird: bestückt, mit Pads, ohne Modell (oder mit einem von hier) und ohne eigenes/eingebettetes. */
export function autoCandidates(board: Board, skip: (f: Footprint) => boolean): Footprint[] {
  return board.footprints.filter(f => f.ref && !f.dnp && f.pads.length && (!f.models.length || isAuto(f)) && !skip(f))
}

/** Gefundene Modelle eintragen: bei Bauteilen ohne Modell, oder statt eines vorher von hier eingetragenen. */
export function applyAuto(board: Board, found: Map<string, AutoModel>): Board {
  let n = 0
  const footprints = board.footprints.map(f => {
    if (f.models.length && !isAuto(f)) return f
    const m = found.get(autoKey(f))?.model
    if (!m || f.models[0] === m) return f
    autoSet.add(m)
    n++; return { ...f, models: [m] }
  })
  return n ? { ...board, footprints } : board
}

const eeMpnCache = new Map<string, Promise<string | null>>()
/** LCSC-Nummer zu einer Hersteller-Teilenummer – nur, wenn genau ein Teil sie exakt trägt. */
function lcscForMpn(mpn: string): Promise<string | null> {
  const k = mpn.trim().toUpperCase()
  let p = eeMpnCache.get(k)
  if (!p) {
    p = api<unknown>('/ext/search?q=' + encodeURIComponent(mpn.trim())).then(j => {
      const exact = parseJlcSearch(j).hits.filter(h => h.mpn.trim().toUpperCase() === k)
      const codes = [...new Set(exact.map(h => h.code))]
      // mehrere Nummern zur selben Teilenummer (Rolle/Gurt) sind dasselbe Teil: die mit dem meisten Lager
      return codes.length ? exact.sort((a, b) => b.stock - a.stock)[0].code : null
    })
    p.catch(() => eeMpnCache.delete(k))
    eeMpnCache.set(k, p)
  }
  return p
}

export interface AutoRun {
  /** nach dem schnellen Offline-Teil (KiCad) und nach jedem Online-Treffer */
  onResult: (found: Map<string, AutoModel>) => void
  onProgress?: (msg: string) => void
  isStale?: () => boolean
}

/** Sucht Modelle für die Bauteiltypen der Kandidaten. Bereits bekannte Ergebnisse (known) werden nicht erneut gesucht –
 *  auch gescheiterte (retry) nicht: die fragt erst „Erneut suchen“ oder das nächste Öffnen wieder, sonst kreist es ohne Netz. */
export async function findModels(cands: Footprint[], known: Map<string, AutoModel>, run: AutoRun): Promise<void> {
  const byKey = new Map<string, Footprint>()
  for (const f of cands) { const k = autoKey(f); if (!known.has(k)) byKey.set(k, f) }
  if (!byKey.size) return
  const found = new Map<string, AutoModel>()

  // 1) KiCad-Bauform über die Pads – lokal und schnell, gilt bis ein Herstellermodell gefunden ist
  run.onProgress?.('Suche passende KiCad-Bauformen …')
  try {
    const items = [...byKey].map(([key, f]) => ({ key, ref: f.ref, lib: f.lib, pads: f.pads.map(p => ({ num: p.num, type: p.type, x: p.local.x, y: p.local.y, w: p.size.x, h: p.size.y })) }))
    const r = await api<{ hits: Record<string, { id: string; model: ModelRef; worst: number } | null>; noLibrary?: true }>('/ext/kicadmatch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) })
    for (const [k] of byKey) {
      const h = r.hits[k]
      found.set(k, h ? { model: h.model, src: 'kicad', detail: `KiCad ${h.id.split(':').pop()} (Pads bis ${h.worst.toFixed(2)} mm)` }
        : { model: null, src: 'none', detail: r.noLibrary ? 'keine KiCad-Bibliothek eingerichtet' : 'keine KiCad-Bauform mit diesen Pads' })
    }
  } catch (e) {
    for (const [k] of byKey) found.set(k, { model: null, src: 'none', detail: 'KiCad-Abgleich fehlgeschlagen: ' + (e as Error).message, retry: true })
  }
  if (run.isStale?.()) return
  run.onResult(new Map(found))

  // 2) Herstellermodell über die LCSC-Nummer (bzw. die Hersteller-Teilenummer) – nacheinander, der Server drosselt ohnehin
  const online = [...byKey].filter(([, f]) => /^C\d{1,12}$/.test(f.props.LCSC ?? '') || (f.props.MPN ?? '').trim().length >= 3)
  let i = 0
  for (const [k, f] of online) {
    if (run.isStale?.()) return
    run.onProgress?.(`Suche Herstellermodelle … ${++i} von ${online.length}`)
    const prev = found.get(k)!
    try {
      let code = /^C\d{1,12}$/.test(f.props.LCSC ?? '') ? f.props.LCSC : null
      if (!code) {
        code = await lcscForMpn(f.props.MPN!)
        if (!code) { found.set(k, { ...prev, detail: prev.detail + '; Teilenummer bei LCSC nicht eindeutig gefunden' }); continue }
      }
      const d = await lcscPart(code)
      const std = d.ee.lf?.footprint
      const m = std ? matchEasyedaModel(f, std) : null
      if (m) { found.set(k, { model: m, src: 'easyeda', detail: `Herstellermodell über ${code}${f.props.LCSC ? '' : ' (aus Teilenummer)'}`, lcsc: code }); run.onResult(new Map(found)); continue }
      const why = !std ? 'EasyEDA führt keine Bauform' : !std.models.length ? 'EasyEDA führt kein 3D-Modell' : 'EasyEDA-Bauform hat andere Pads'
      found.set(k, { ...prev, detail: `${prev.detail}; ${code}: ${why}` })
    } catch (e) {
      // Netz weg oder EasyEDA bremst: beim nächsten Anlass erneut versuchen
      found.set(k, { ...prev, detail: `${prev.detail}; online nicht erreichbar (${(e as Error).message})`, retry: true })
    }
  }
  run.onResult(new Map(found))
}
