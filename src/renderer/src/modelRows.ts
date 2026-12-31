// Welche Bauteile haben ein echtes 3D-Modell, welche nicht, und warum? Grundlage der Liste „Bauteile ohne echtes Modell" (modelList.tsx).
import type { Footprint, ModelRef } from '@core/model'
import type { DrawnPart } from '@core/drawnParts'
import type { ModelFrom, ModelPlan, PartModels } from '@core/library/partModels'
import { modelPath, modelSpots } from '@core/library/partModels'
import { foundModel } from '@core/modelBody'
import { EMBED } from '@core/kicad/pcbModels'
import { autoKey, wantsModel, type AutoModel, type Miss } from './modelAuto'
import type { ModelFile } from './modelLoad'
import { refSort } from './util'

export interface ModelGroup { lib: string; refs: string[]; why: string[]; /** Suche oder Einlesen läuft noch */ open: boolean }
export interface ModelSummary {
  /** Bauteile, zu denen ein Modell gehört (bestückt, mit Körper), und wie viele davon hier eines haben */
  total: number; real: number
  /** Herkunft der vorhandenen Modelle: Anzahl Bauteile */
  from: Partial<Record<ModelFrom, number>>
  /** automatisch gefunden: vom Hersteller (EasyEDA) und über die Pads aus der KiCad-Bibliothek */
  auto: { easyeda: number; kicad: number }
  without: ModelGroup[]
  /** gezeichneter Körper vom Nutzer angenommen */
  drawn: ModelGroup[]
  /** Bauteile ohne echtes Modell, nach ihrem Platz in Board.footprints: lädt noch, Ersatzdarstellung oder als solche angenommen */
  bare: Map<number, Bare>
  /** nur im Bestückungsdruck gezeichnete Teile (drawnParts.ts); sie zählen als Ersatzdarstellung, gehören aber zu keinem Bauteil */
  printed: readonly DrawnPart[]
}
export type Bare = 'load' | 'stand' | 'drawn'
/** „12 echte Modelle · 3 Ersatzdarstellungen (nicht maßgetreu)"; stand zählt angenommene mit, denn auch sie sind nur gezeichnet */
export function standCount(s: Pick<ModelSummary, 'real' | 'bare'> & Partial<Pick<ModelSummary, 'printed'>>): { real: number; stand: number; load: number; printed: number; text: string } {
  let load = 0; for (const v of s.bare.values()) if (v === 'load') load++
  const printed = s.printed?.length ?? 0, stand = s.bare.size - load + printed
  return { real: s.real, stand, load, printed, text: [`${s.real} ${s.real === 1 ? 'echtes Modell' : 'echte Modelle'}`, stand ? `${stand} Ersatzdarstellung${stand === 1 ? '' : 'en'} (nicht maßgetreu)${printed ? `, davon ${printed} nur aufgedruckt, nicht in der Stückliste` : ''}` : '', load ? `${load} ${load === 1 ? 'lädt' : 'laden'} noch` : ''].filter(Boolean).join(' · ') }
}

const MISS: Record<Miss, string> = {
  noLibrary: 'Die KiCad-Bibliothek mit den 3D-Modellen ist auf diesem Rechner nicht eingerichtet (Bibliothek öffnen → „Bibliotheksordner wählen").',
  noMatch: 'In der KiCad-Bibliothek passt keine Bauform (Pads, Art und Maße).',
  noNumber: 'Das Bauteil hat keine LCSC- oder Hersteller-Teilenummer, darum lässt sich das Modell des Herstellers nicht suchen.',
  numberUnclear: 'Die Hersteller-Teilenummer ist bei LCSC nicht eindeutig zu finden.',
  noShape: 'EasyEDA führt zu dieser LCSC-Nummer keine Bauform.',
  noModel: 'EasyEDA führt zu dieser LCSC-Nummer kein 3D-Modell.',
  otherPads: 'Das Modell bei EasyEDA gehört zu einer Bauform mit anderen Pads.',
  paused: 'Die Suche ist angehalten, weil EasyEDA die Abfragen bremst. Sie geht in gut einer Minute von selbst weiter.',
  offline: 'Die Bauteilsuche im Internet ist gerade nicht erreichbar.',
  off: 'Online-Abfragen sind ausgeschaltet, darum wird das Modell des Herstellers nicht gesucht (Klick auf die Versionsnummer).',
  wrong: 'Ein gefundenes Modell passt nicht zum Bauteil und wird nicht gezeigt.',
  failed: 'Der Abgleich mit der KiCad-Bibliothek ist fehlgeschlagen.'
}

/** Verweis auf die KiCad-Bibliothek (${KICAD8_3DMODEL_DIR}/…, früher ${KISYS3DMOD}/…) */
const ofKicad = (m: ModelRef) => /^(KICAD\d*_3DMODEL_DIR|KISYS3DMOD)$/.test(modelPath(m.path).root)
/** Warum es zu einem Verweis aus der Quelldatei hier kein Modell gibt */
export function refReason(m: ModelRef, files: Map<string, ModelFile>): string {
  const file = m.path.replace(/\\/g, '/').split('/').pop()!, spots = modelSpots(m), broken = spots.map(s => files.get(s.key)).find(f => f?.state === 'bad')
  if (/^easyeda:/i.test(m.path)) return broken ? `Das 3D-Modell von EasyEDA ließ sich nicht holen: ${broken.why ?? 'keine Antwort'}.` : 'EasyEDA hat zum 3D-Modell dieser Bauform keine Datei.'
  if (broken) return `„${file}" ist nicht zu verwenden: ${broken.why ?? 'nicht lesbar.'}`
  if (m.path.startsWith(EMBED)) return spots.length ? `Das eingebettete Modell „${file}" fehlt in der Platinendatei.` : `Das eingebettete Modell „${file}" liegt nur als ${/\.wr[lz]$/i.test(file) ? 'VRML (.wrl)' : `„.${file.split('.').pop()}"`} vor. BoardLab braucht es als STEP.`
  if (modelPath(m.path).root === 'KIPRJMOD') return `Die Modelldatei liegt nicht im Ordner der Platine: ${m.path}`
  // Verweis auf die KiCad-Bibliothek: Sie ist da, nur diese Datei fehlt darin
  if (ofKicad(m)) return `Die KiCad-Bibliothek enthält dieses 3D-Modell nicht: ${m.path.replace(/^[^/]*\//, '')}`
  return `Den Modellpfad gibt es auf diesem Rechner nicht: ${m.path}`
}

function reasons(p: PartModels, known: Map<string, AutoModel>, files: Map<string, ModelFile>, searching: boolean): { why: string[]; open: boolean } {
  if (p.open) return { why: ['Das Modell wird gerade geladen.'], open: true }
  if (p.wrong) { const s = searching && !known.get(autoKey(p.f)); return { why: [...new Set(p.wrong.map(w => w.why + ' Darum steht hier ein gezeichneter Körper.')), ...(s ? ['Ein anderes Modell wird gesucht …'] : [])], open: s } }
  const r = known.get(autoKey(p.f)), bare = r?.miss.includes('noLibrary'), found = foundModel(p.f)
  // ohne eingerichtete Bibliothek liegt es nicht an der einzelnen Datei
  const why = [...new Set(p.missing.filter(m => !bare || !ofKicad(m)).map(m => refReason(m, files)))]
  if (found) { const s = modelSpots(found).map(x => files.get(x.key)).find(f => f?.state === 'bad' || f?.state === 'missing'); why.push(`Das gefundene Modell ließ sich nicht holen${s?.why ? `: ${s.why}` : '.'}`); return { why, open: false } }
  if (!r) return searching ? { why: [...why, 'Ein passendes Modell wird gesucht …'], open: true } : { why, open: false }
  return { why: [...why, ...r.miss.map(m => MISS[m])], open: false }
}

const part = (f: Footprint) => f.lib || '(ohne Bauform)'
/** searching: Suche läuft gerade; wanted: braucht das Bauteil ein Modell? (Standard: modelAuto.wantsModel) */
export function modelSummary(plan: ModelPlan, known: Map<string, AutoModel>, files: Map<string, ModelFile>, searching: boolean, wanted: (f: Footprint) => boolean = wantsModel, printed: readonly DrawnPart[] = []): ModelSummary {
  const out: ModelSummary = { total: 0, real: 0, from: {}, auto: { easyeda: 0, kicad: 0 }, without: [], drawn: [], bare: new Map(), printed }
  const without = new Map<string, ModelGroup>(), drawn = new Map<string, ModelGroup>()
  for (const [i, p] of plan.parts.entries()) {
    const f = p.f
    if (f.dnp || !f.ref || !p.use.length && !wanted(f)) continue
    out.total++
    if (p.use.length) {
      out.real++; if (p.from) out.from[p.from] = (out.from[p.from] ?? 0) + 1
      if (p.from === 'auto') out.auto[foundModel(f)?.src ?? 'kicad']++
      continue
    }
    const { why, open } = reasons(p, known, files, searching), into = f.drawn ? drawn : without, key = part(f), g = into.get(key)
    out.bare.set(i, open ? 'load' : f.drawn ? 'drawn' : 'stand')
    if (g) { g.refs.push(f.ref); g.open ||= open; for (const w of why) if (!g.why.includes(w)) g.why.push(w) } else into.set(key, { lib: f.lib, refs: [f.ref], why: [...why], open })
  }
  const sorted = (m: Map<string, ModelGroup>) => [...m.values()].map(g => ({ ...g, refs: g.refs.sort(refSort) })).sort((a, b) => b.refs.length - a.refs.length || a.lib.localeCompare(b.lib))
  out.without = sorted(without); out.drawn = sorted(drawn)
  return out
}
