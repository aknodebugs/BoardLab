// Automatische 3D-Modellsuche für Bauteile, zu denen hier keine Modelldatei liegt – ohne Knopfdruck. Dazu zählen auch Bauteile,
// deren Verweis ins Leere geht (${EASYEDA2KICAD}/…, Pfade eines anderen Rechners): Der Verweis bleibt für den Rückweg nach
// KiCad stehen, das gefundene Modell liegt daneben (Footprint.found).
// Reihenfolge: KiCad-Bauform mit denselben Pads (offline), sonst oder bei Teilen mit eigener Form (Stecker, Schalter, Module)
// das Modell des Herstellerteils über die LCSC-Nummer (EasyEDA). Ohne LCSC-Nummer wird sie über die Hersteller-Teilenummer
// gesucht (nur bei eindeutigem Treffer). Ein Modell gilt nur, wenn seine Pads auf die des Bauteils passen (padFit.ts) – lieber
// ein gezeichneter Körper als ein falsches oder schief sitzendes Modell.
import { isFiducial, isTestPoint, type Board, type Footprint, type ModelRef } from '@core/model'
import { classify, type PkgInfo } from '@core/packages'
import { foundModel, visibleModels } from '@core/modelBody'
import { isEasyedaModel, matchEasyedaModel, parseEasyeda, parseJlcSearch } from '@core/library/online'
import { plainName, shapeOf, transferModel } from '@core/library/modelChain'
import { fitShared, partPads } from '@core/library/padFit'
import type { ModelPlan } from '@core/library/partModels'
import { lcscOf, mpnOf } from '@core/export/jlc'
import type { PartData } from '../../net/ext'
import { api } from './partSource'

export type ModelSource = 'easyeda' | 'kicad' | 'none'
/** Warum die Suche kein (oder kein besseres) Modell brachte; Klartext dazu in modelList.tsx */
export type Miss = 'noLibrary' | 'noMatch' | 'noNumber' | 'numberUnclear' | 'noShape' | 'noModel' | 'otherPads' | 'paused' | 'offline' | 'off' | 'failed' | 'wrong'
type Found = NonNullable<Footprint['found']>
export interface AutoModel { model: Found | null; src: ModelSource; detail: string; miss: Miss[]; lcsc?: string; retry?: boolean }

/** JP, SJ und SB heißen Lötbrücken, manchmal aber auch Stiftleisten und Taster */
const PLUGGED = new Set<PkgInfo['kind']>(['header', 'socket', 'switch', 'connector', 'terminal'])
/** Braucht das Bauteil überhaupt ein Modell? Netzbrücken, Lötbrücken, Prüfpunkte, Passermarken, Löcher und Logos sind nur Kupfer und Farbe. */
export function wantsModel(f: Footprint, k: PkgInfo = classify(f)): boolean {
  const ref = f.ref.trim()
  return !!ref && k.kind !== 'none' && k.kind !== 'mech' && !f.netTie && !f.role && !isFiducial(f) && !isTestPoint(f) && !/^(NT|FID|LOGO)\d*$/i.test(ref) && (!/^(JP|SJ|SB)\d*$/i.test(ref) || PLUGGED.has(k.kind)) && partPads(f).length > 0
}

/** Gleiche Bauform, gleiche Nummern → gleiches Ergebnis; so wird je Bauteiltyp nur einmal gesucht. */
export const autoKey = (f: Footprint): string => {
  // Bibliotheken mit demselben Namen für verschiedene Fassungen unterscheiden sich in den Pads
  const pads = partPads(f), sum = pads.reduce((s, p) => s + Math.abs(p.local.x) * 3 + Math.abs(p.local.y) * 7 + p.size.x + p.size.y, 0)
  // Bauhöhe und Modellangaben entscheiden mit, ob ein Modell passt (modelCheck.ts): Was hier nicht passt, kann beim höheren Teil richtig sein
  const told = [f.height ?? '', f.props.Height ?? '', f.props['3D Model Title'] ?? '', f.model3d ? [...f.model3d.size, ...f.model3d.rotate, ...f.model3d.offset].map(v => v.toFixed(2)).join() : '']
  return [f.lib, f.ref.replace(/[\d_.-].*$/, ''), lcscOf(f.props), partNumber(f), pads.length, sum.toFixed(1), ...told].join('|')
}
/** Hersteller-Teilenummer; manche Bibliotheken nennen das Feld nur „Part Number" */
const partNumber = (f: Footprint): string => mpnOf(f.props) || Object.entries(f.props).find(([k, v]) => /^part[ _]?number$/i.test(k.trim()) && /^[A-Z0-9][\w./+#-]{3,}$/i.test(v.trim()) && /\d/.test(v))?.[1].trim() || ''

/** Das Modell in der Bauform stammt von dieser Suche (das Bauteil hatte keines) */
const fromSearch = (f: Footprint): boolean => { const m = foundModel(f), v = visibleModels(f); return !!m && v.length === 1 && v[0].path === m.path }

/**
 * Gefundene Modelle eintragen (known: Ergebnis je Bauteiltyp). pick wählt die Bauteile, denen hier ein Modell fehlt. Ohne
 * eigenen Verweis kommt das Modell auch in die Bauform, damit der KiCad-Export es mitnimmt.
 */
export function applyAuto(board: Board, known: Map<string, AutoModel>, pick: (f: Footprint) => boolean): Board {
  let n = 0
  const footprints = board.footprints.map(f => {
    const old = foundModel(f)
    if (!old && !pick(f)) return f
    const r = known.get(autoKey(f))
    if (!r) return f
    const own = fromSearch(f), m = wantsModel(f) ? r.model : null
    // ein nur über die Pads gefundenes Modell fällt weg, wenn die Suche es heute ablehnt; ein Herstellermodell nur, wenn es nicht zum Bauteil passt
    if (!m) { if (!old || old.src !== 'kicad' && !rejected.has(rejectKey(f, old))) return f; n++; const { found: _, ...rest } = f; return own ? { ...rest, models: [] } : rest }
    if (old && sameModel(old, m)) return f
    if (old?.src === 'easyeda' && m.src === 'kicad' && !rejected.has(rejectKey(f, old))) return f
    n++
    const { src: _, ...ref } = m
    return { ...f, found: m, ...(own || !f.models.length ? { models: [ref] } : {}) }
  })
  return n ? { ...board, footprints } : board
}

/** Gefundene Modelle, die nach dem Laden nicht zu ihrem Bauteil passten (modelCheck.ts). Die Suche nimmt sie nicht noch einmal. */
const rejected = new Set<string>()
const rejectKey = (f: Footprint, m: ModelRef) => autoKey(f) + '|' + m.path
/** „Erneut suchen" prüft Abgelehntes neu; bei einer anderen Platine gelten nur gleiche Bauteile mit schon bekanntem Ergebnis weiter als abgelehnt */
export const forgetRejected = (): void => rejected.clear()
/** Hat die Suche ein Herstellermodell dazugebracht? Dann lohnt es sich, nach einer Pause weiterzusuchen. */
export const foundMore = (now: Iterable<[string, AutoModel]>, known: ReadonlyMap<string, AutoModel>): boolean => [...now].some(([k, v]) => v.src === 'easyeda' && known.get(k)?.src !== 'easyeda')
/**
 * Abgelehnte Modelle merken und ihre Suchergebnisse (known) vergessen, damit die nächste Quelle gefragt wird: nach der KiCad-Bauform das
 * Modell des Herstellers und umgekehrt. true = es ist neu zu suchen.
 */
export function rejectWrong(plan: ModelPlan, known: Map<string, AutoModel>): boolean {
  let n = 0
  for (const p of plan.parts) {
    const m = foundModel(p.f)
    if (!p.wrong || p.use.length || !m) continue
    rejected.add(rejectKey(p.f, m))
    const k = autoKey(p.f)
    if (known.get(k)?.model?.path === m.path) { known.delete(k); n++ }
  }
  return n > 0
}
const sameModel = (a: ModelRef, b: ModelRef) => a.path === b.path && [...a.offset, ...a.rotate].every((v, i) => Math.abs(v - [...b.offset, ...b.rotate][i]) < 1e-6)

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

/** Das Teil steht über seine Nummer fest, nur seine Bauform wurde im Projekt umgezeichnet: Heißt sie noch wie bei EasyEDA, genügen 70 % gemeinsame Pads, sonst müssen alle eigenen passen. */
export function redrawnModel(f: Footprint, std: Footprint): ModelRef | null {
  const m = std.models[0], fit = m && isEasyedaModel(m.path) ? fitShared(partPads(f), partPads(std), plainName(f.lib) === plainName(std.lib) ? 0.7 : 1) : null
  return fit && transferModel(m, fit)
}

export interface AutoRun {
  /** nach dem schnellen Offline-Teil (KiCad) und nach jedem Online-Treffer */
  onResult: (found: Map<string, AutoModel>) => void
  onProgress?: (msg: string) => void
  isStale?: () => boolean
}

/** Genormte Gehäuse: Das Bibliotheksmodell sieht aus wie das des Herstellers – dafür muss niemand online gefragt werden. */
const STANDARD = new Set<PkgInfo['kind']>(['chipR', 'chipC', 'chipL', 'chipLED', 'chipF', 'diode', 'tantal', 'gullwing', 'qfn', 'bga', 'dpak', 'to220', 'to92', 'crystalSMD', 'crystalTHT', 'header', 'axial'])
/** Drosseln über 3 mm und SMD-Elkos sehen je Hersteller anders aus (Kernform, Polstreifen): Dort lohnt die Nachfrage */
const standard = (k: PkgInfo) => STANDARD.has(k.kind) && !(k.kind === 'chipL' && Math.max(k.l, k.w) > 3)
const base = (p: string) => p.replace(/\\/g, '/').split('/').pop()!.replace(/\.[a-z]+$/i, '')

/** Sucht Modelle für die Bauteiltypen der Kandidaten. Bereits bekannte Ergebnisse (known) werden nicht erneut gesucht –
 *  auch gescheiterte (retry) nicht: die fragt erst „Erneut suchen", die Fortsetzung nach einer Pause oder das nächste Öffnen wieder. */
export async function findModels(cands: Footprint[], known: Map<string, AutoModel>, run: AutoRun): Promise<void> {
  const byKey = new Map<string, Footprint>()
  for (const f of cands) { const k = autoKey(f); if (!known.has(k) && !byKey.has(k)) byKey.set(k, f) }
  if (!byKey.size) return
  const found = new Map<string, AutoModel>()

  // 1) KiCad-Bauform über die Pads – lokal und schnell, gilt bis ein Herstellermodell gefunden ist
  run.onProgress?.('Suche passende KiCad-Bauformen …')
  try {
    const items = [...byKey].map(([key, f]) => ({
      key, ref: f.ref, lib: f.lib, names: visibleModels(f).map(m => base(m.path)), body: shapeOf(classify(f)),
      pads: partPads(f).map(p => ({ num: p.num, type: p.type, ...p.local, w: p.size.x, h: p.size.y }))
    }))
    const r = await api<{ hits: Record<string, { id: string; model: ModelRef; worst: number } | null>; noLibrary?: true }>('/ext/kicadmatch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) })
    for (const [k] of byKey) {
      const h = r.hits[k]
      if (h && rejected.has(k + '|' + h.model.path)) { found.set(k, { model: null, src: 'none', miss: ['wrong'], detail: `KiCad ${h.id.split(':').pop()} passt nicht zum Bauteil` }); continue }
      found.set(k, h ? { model: { ...h.model, src: 'kicad' }, src: 'kicad', miss: [], detail: `KiCad ${h.id.split(':').pop()} (Pads bis ${h.worst.toFixed(2).replace('.', ',')} mm)` }
        : { model: null, src: 'none', miss: [r.noLibrary ? 'noLibrary' : 'noMatch'], detail: r.noLibrary ? 'keine KiCad-Bibliothek eingerichtet' : 'keine KiCad-Bauform mit diesen Pads und Maßen' })
    }
  } catch (e) {
    for (const [k] of byKey) found.set(k, { model: null, src: 'none', miss: ['failed'], detail: 'KiCad-Abgleich fehlgeschlagen: ' + (e as Error).message, retry: true })
  }
  if (run.isStale?.()) return
  run.onResult(new Map(found))

  // 2) Herstellermodell über die LCSC-Nummer (bzw. die Hersteller-Teilenummer)
  const online: [string, Footprint][] = []
  for (const [k, f] of byKey) {
    const hit = found.get(k)!
    if (hit.model && standard(classify(f))) continue
    if (lcscOf(f.props) || partNumber(f).length >= 3) online.push([k, f]); else found.set(k, { ...hit, miss: [...hit.miss, 'noNumber'] })
  }
  const total = online.length
  let i = 0, paused = false
  const one = async ([k, f]: [string, Footprint]) => {
    const prev = found.get(k)!, no = (miss: Miss, detail: string, retry?: boolean) => found.set(k, { ...prev, miss: [...prev.miss, miss], detail: `${prev.detail}; ${detail}`, ...(retry ? { retry: true } : {}) })
    if (paused) { no('paused', 'Suche angehalten: EasyEDA bremst', true); return }
    run.onProgress?.(`Suche Herstellermodelle … ${++i} von ${total}`)
    try {
      const given = lcscOf(f.props), code = given || await lcscForMpn(partNumber(f))
      if (!code) { no('numberUnclear', `Teilenummer „${partNumber(f)}" bei LCSC nicht eindeutig gefunden`); return }
      const d = await api<PartData>('/ext/part?code=' + code)
      // keine Antwort ist etwas anderes als „führt das Teil nicht"
      if (!d.easyeda && !d.easyedaNone && !d.unknown) throw new Error(d.easyedaWhy ?? 'EasyEDA antwortet nicht')
      const std = d.easyeda ? parseEasyeda(d.easyeda).lf?.footprint : undefined, m = std ? matchEasyedaModel(f, std) ?? redrawnModel(f, std) : null
      if (m && rejected.has(k + '|' + m.path)) { no('wrong', `${code}: Das Modell bei EasyEDA passt nicht zum Bauteil`); return }
      if (m) { found.set(k, { model: { ...m, src: 'easyeda' }, src: 'easyeda', miss: [], detail: `Herstellermodell über ${code}${given ? '' : ' (aus Teilenummer)'}`, lcsc: code }); if (!run.isStale?.()) run.onResult(new Map(found)); return }
      if (!std) no('noShape', `${code}: EasyEDA führt keine Bauform`); else if (!std.models.length) no('noModel', `${code}: EasyEDA führt kein 3D-Modell`); else no('otherPads', `${code}: EasyEDA-Bauform hat andere Pads`)
    } catch (e) {
      // Netz weg oder EasyEDA bremst: beim nächsten Anlass erneut versuchen
      const msg = (e as Error).message
      if (/bremst/.test(msg)) { paused = true; no('paused', 'Suche angehalten: EasyEDA bremst', true) } else if (/ausgeschaltet/.test(msg)) no('off', msg, true); else no('offline', `online nicht erreichbar (${msg})`, true)
    }
  }
  // zwei zugleich: mehr lässt der Zugang zu EasyEDA ohnehin nicht durch (net/ext.ts)
  await Promise.all([0, 1].map(async () => { for (let e = online.shift(); e && !run.isStale?.(); e = online.shift()) await one(e) }))
  if (!run.isStale?.()) run.onResult(new Map(found))
}
